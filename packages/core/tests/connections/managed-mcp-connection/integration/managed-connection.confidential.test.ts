/**
 * Connections that sign in with a confidential client Scarn's operator set
 * (plan Phase 4, decision 12): the catalog's `github-mcp` preset pointed at a
 * loopback fake that knows only that client and requires its secret on every
 * token request, by the one auth method its metadata advertises.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { eq } from "drizzle-orm";
import { acquireManagedAccessToken } from "@/connections/managed-mcp-connection/application/acquire-managed-access-token";
import { getDb } from "@/lib/db";
import { managedMcpConnections } from "@/lib/db/schema";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import type { FakeMcpConfidentialClient } from "tests/connections/support/fake-mcp-clients";
import { createManagedConnectionHarness } from "./managed-connection-test-support";

const HOUR_MS = 60 * 60 * 1000;
const PRESET = "github-mcp";
/** GitHub MCP signs in with the client keyed `github` (decision 10). */
const CLIENT_KEY = "github";
const CLIENT_SECRET = "operator-secret-do-not-leak+/=";

const formEncode = (value: string) =>
  encodeURIComponent(value).replace(/%20/gu, "+");

const basicOf = (clientId: string, secret: string) =>
  `Basic ${btoa(`${formEncode(clientId)}:${formEncode(secret)}`)}`;

const failureOf = async (promise: Promise<object>): Promise<unknown> => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
};

const describeConfidential = (client: FakeMcpConfidentialClient) => {
  const harness = createManagedConnectionHarness({
    confidentialClient: client,
    tokenErrorsAsOk: true,
  });
  const { fake, clock, appContext, apiClient, origin, logs } = harness;

  afterEach(() => {
    fake.reset();
    clock.reset();
  });

  afterAll(async () => {
    await fake.stop();
  });

  const connectToReady = async (label: string) => {
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    const started = await unwrapAsync(
      harness
        .connections(projectId)
        .post(
          { preset: PRESET },
          { headers: { ...owner.authHeaders, origin } },
        ),
    );
    const callbackUrl = await harness.authorize(started.authorizationUrl);
    const { location } = await harness.callback(callbackUrl, owner.authHeaders);
    expect(location.searchParams.get("error")).toBeNull();
    const pending = await harness.getConnection(
      owner,
      projectId,
      started.connectionId,
    );
    if (!pending.candidate) {
      throw new Error("expected a candidate");
    }
    const ready = await unwrapAsync(
      harness
        .connections(projectId)({ connectionId: started.connectionId })
        .candidate.confirm.post(
          {
            candidateId: pending.candidate.id,
            fingerprint: pending.candidate.fingerprint,
            expectedVersion: pending.version,
          },
          { headers: { ...owner.authHeaders, origin } },
        ),
    );
    return {
      owner,
      projectId,
      connectionId: started.connectionId,
      authorizationUrl: new URL(started.authorizationUrl),
      ready,
    };
  };

  const acquire = (projectId: UuidV7, connectionId: string) =>
    acquireManagedAccessToken(
      { projectId, connectionId: parseUuidV7(connectionId) },
      appContext,
    );

  const expectAuthenticated = (call: {
    params: Record<string, string>;
    authorization: string | null;
  }) => {
    expect(call.params["client_id"]).toBe(client.clientId);
    if (client.authMethod === "client_secret_post") {
      expect(call.params["client_secret"]).toBe(CLIENT_SECRET);
      expect(call.authorization).toBeNull();
    } else {
      expect(call.params["client_secret"]).toBeUndefined();
      expect(call.authorization).toBe(basicOf(client.clientId, CLIENT_SECRET));
    }
  };

  const expectNoSecretIn = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    connectionId: string,
  ) => {
    const connection = await harness.getConnection(
      owner,
      projectId,
      connectionId,
    );
    expect(JSON.stringify(connection)).not.toContain(CLIENT_SECRET);
    expect(logs.join("\n")).not.toContain(CLIENT_SECRET);
  };

  test("connects, refreshes and disconnects, authenticating every token request", async () => {
    const { owner, projectId, connectionId, authorizationUrl, ready } =
      await connectToReady(`confidential-${client.authMethod}`);

    expect(ready).toMatchObject({ state: "ready", preset: PRESET });
    expect(authorizationUrl.origin).toBe(fake.origin);
    expect(authorizationUrl.searchParams.get("client_id")).toBe(
      client.clientId,
    );
    expect(authorizationUrl.searchParams.get("client_secret")).toBeNull();
    expect(fake.callsTo("register")).toHaveLength(0);
    const [exchange] = fake.callsTo("token");
    if (!exchange) throw new Error("expected a code exchange");
    expectAuthenticated(exchange);

    clock.advance(HOUR_MS);
    const token = await acquire(parseUuidV7(projectId), connectionId);

    expect(token.accessToken).toBe(fake.issuedTokens.at(-2) ?? "");
    const [refresh] = fake.callsTo("refresh");
    if (!refresh) throw new Error("expected a refresh");
    expectAuthenticated(refresh);

    const disconnected = await harness.disconnect(
      owner,
      projectId,
      connectionId,
    );
    expect(disconnected).toMatchObject({
      connection: { state: "disconnected" },
    });
    for (const call of fake.callsTo("revoke")) {
      expectAuthenticated(call);
    }
    await expectNoSecretIn(owner, parseUuidV7(projectId), connectionId);
  });

  test("a connection saved as github before the rename refreshes with the github client before and after the migration", async () => {
    const { owner, projectId, connectionId } = await connectToReady(
      `confidential-legacy-${client.authMethod}`,
    );
    const listedConnection = async () =>
      (
        await unwrapAsync(
          apiClient.api.projects({ projectId }).connectors.get({
            headers: owner.authHeaders,
          }),
        )
      ).find((entry) => entry.id === PRESET)?.connection;
    const reshape = async (name: string, preset: string) => {
      await getDb()
        .update(managedMcpConnections)
        .set({ name, preset })
        .where(eq(managedMcpConnections.id, parseUuidV7(connectionId)));
    };

    await reshape("github", "github");
    expect(await listedConnection()).toMatchObject({ id: connectionId });
    clock.advance(HOUR_MS);
    await acquire(parseUuidV7(projectId), connectionId);

    await reshape("github-mcp", "github-mcp");
    clock.advance(HOUR_MS);
    await acquire(parseUuidV7(projectId), connectionId);

    const refreshes = fake.callsTo("refresh");
    expect(refreshes).toHaveLength(2);
    for (const refresh of refreshes) {
      expectAuthenticated(refresh);
    }
  });

  test("a client the operator replaced isn't sent on refresh; the connection needs reconnecting", async () => {
    const { owner, projectId, connectionId } = await connectToReady(
      `confidential-replaced-${client.authMethod}`,
    );
    await appContext.managedConfidentialClients.save(
      CLIENT_KEY,
      "another-client",
      "another-secret",
    );
    clock.advance(HOUR_MS);

    try {
      expect(
        await failureOf(acquire(parseUuidV7(projectId), connectionId)),
      ).toBeInstanceOf(Error);
      expect(fake.refreshCount).toBe(0);
      expect(
        await harness.getConnection(
          owner,
          parseUuidV7(projectId),
          connectionId,
        ),
      ).toMatchObject({ state: "reconnect_required" });
    } finally {
      await appContext.managedConfidentialClients.save(
        CLIENT_KEY,
        client.clientId,
        CLIENT_SECRET,
      );
    }
  });

  test("a rejected refresh answered with HTTP 200, as GitHub does, needs reconnecting", async () => {
    const { owner, projectId, connectionId } = await connectToReady(
      `confidential-200-error-${client.authMethod}`,
    );
    fake.faults.refresh = "invalid_grant";
    clock.advance(HOUR_MS);

    expect(
      await failureOf(acquire(parseUuidV7(projectId), connectionId)),
    ).toBeInstanceOf(Error);

    expect(fake.refreshCount).toBe(1);
    expect(
      await harness.getConnection(owner, parseUuidV7(projectId), connectionId),
    ).toMatchObject({ state: "reconnect_required" });
    await expectNoSecretIn(owner, parseUuidV7(projectId), connectionId);
  });
};

describe("a connection with a confidential client (client_secret_post)", () => {
  describeConfidential({
    clientId: "Iv1.operator-post",
    clientSecret: CLIENT_SECRET,
    authMethod: "client_secret_post",
  });
});

describe("a connection with a confidential client (client_secret_basic)", () => {
  describeConfidential({
    clientId: "operator basic:client",
    clientSecret: CLIENT_SECRET,
    authMethod: "client_secret_basic",
  });
});

describe("a confidential preset the operator hasn't set up", () => {
  const harness = createManagedConnectionHarness({
    confidentialClient: {
      clientId: "Iv1.unset",
      clientSecret: CLIENT_SECRET,
      authMethod: "client_secret_post",
      operatorSetsClient: false,
    },
  });
  const { fake, apiClient, origin } = harness;

  afterAll(async () => {
    await fake.stop();
  });

  test("lists OAuth as not configured and refuses to start it before discovery", async () => {
    const owner = await createProjectSecretsTestUser("confidential-unset");
    const projectId = await createProjectSecretsTestProject(apiClient, owner);

    const listed = await unwrapAsync(
      apiClient.api.projects({ projectId }).connectors.get({
        headers: owner.authHeaders,
      }),
    );
    const github = listed.find((entry) => entry.id === PRESET);
    expect(
      github?.auth.find((method) => method.type === "oauth"),
    ).toMatchObject({
      available: false,
      unavailableReason: "oauth_not_configured",
    });
    expect(
      github?.auth.find((method) => method.type === "oauth")
        ?.unavailableMessage,
    ).toContain("GitHub");

    const { error } = await harness
      .connections(projectId)
      .post({ preset: PRESET }, { headers: { ...owner.authHeaders, origin } });

    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({
      code: "MANAGED_CONNECTION_CLIENT_NOT_CONFIGURED",
    });
    expect(fake.callsTo("protected_resource_metadata")).toHaveLength(0);
  });
});
