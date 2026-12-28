/**
 * Signing in to a project connector with OAuth (ADR 0041, plan step 5b):
 * the custom flow runs on the connector's URL with its scopes, the
 * connection points at the connector, and a reconnect after a push signs
 * in to the connector's current definition. A push that changes the
 * connector's scopes moves the connection to `reconnect_required`.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { removeUndecryptableSigningKeys } from "@scarn/identity/testing/access-jwt-signing-keys";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { mcpConnectionServerOf } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import {
  ProjectConnectorEntity,
  type ProjectConnectorDefinitionDocument,
} from "@/connections/project-connector/domain/project-connector-entity";
import type { PutProjectConnectorsInput } from "@/connections/project-connector/contracts/project-connector-push-contracts";
import { getDb } from "@/lib/db";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";

const NOW = new Date("2026-12-28T12:00:00.000Z");

const asConnector = (json: object) =>
  json as unknown as PutProjectConnectorsInput["connectors"][number];

describe("project connector OAuth", () => {
  const harness = createManagedConnectionHarness({ preset: null });
  const { fake, clock, app, apiClient, appContext, connections, origin } =
    harness;

  afterEach(() => {
    fake.reset();
    clock.reset();
  });

  afterAll(async () => {
    await fake.stop();
  });

  const definition = (scopes: string[]) =>
    ({
      id: "acme-files",
      label: "Acme Files",
      description: "Acme's files.",
      options: [
        {
          name: "path",
          label: "Path",
          default: "mcp",
          choices: [
            { value: "mcp", label: "MCP" },
            { value: "other", label: "Other" },
          ],
        },
      ],
      backend: { type: "mcp-remote", url: `${fake.origin}/{path}` },
      auth: [{ id: "oauth", type: "oauth", label: "Sign in", scopes }],
    }) as unknown as ProjectConnectorDefinitionDocument;

  const push = async (projectId: UuidV7, scopes: string[]) => {
    const connector = ProjectConnectorEntity.create({
      projectId,
      definition: definition(scopes),
      pushedByUserId: createUuidV7(),
      now: NOW,
    });
    await getDb().transaction(
      async (tx) =>
        await appContext.projectConnectorRepo.replaceForPush(
          { projectId, pushed: [connector], now: NOW },
          tx,
        ),
    );
    return connector;
  };

  const setUp = async (label: string) => {
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    const connector = await push(projectId, ["files:read"]);
    return { owner, projectId, connector };
  };

  const browser = (owner: ProjectSecretsTestUser) => ({
    headers: { ...owner.authHeaders, origin },
  });

  const signInToReady = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
  ) => {
    const started = await unwrapAsync(
      connections(projectId).post({ preset: "acme-files" }, browser(owner)),
    );
    const callbackUrl = await harness.authorize(started.authorizationUrl);
    await harness.callback(callbackUrl, owner.authHeaders);
    const pending = await harness.getConnection(
      owner,
      projectId,
      started.connectionId,
    );
    if (!pending.candidate) throw new Error("expected a candidate");
    return await unwrapAsync(
      connections(projectId)({
        connectionId: started.connectionId,
      }).candidate.confirm.post(
        {
          candidateId: pending.candidate.id,
          fingerprint: pending.candidate.fingerprint,
          expectedVersion: pending.version,
        },
        browser(owner),
      ),
    );
  };

  test("the connector list offers its OAuth method", async () => {
    const { owner, projectId } = await setUp("pc-oauth-list");

    const listed = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors.get({ headers: owner.authHeaders }),
    );
    const entry = listed.find((each) => each.id === "acme-files");

    expect(entry).toMatchObject({
      source: "project",
      oauthStartable: true,
      auth: [
        {
          id: "oauth",
          type: "oauth",
          available: true,
          unavailableReason: null,
        },
      ],
    });
  });

  test("starting uses the connector's URL and scopes and points the connection at it", async () => {
    const { owner, projectId, connector } = await setUp("pc-oauth-start");
    fake.scopes = ["files:read"];

    const ready = await signInToReady(owner, projectId);

    expect(fake.callsTo("authorize")[0]?.params["scope"]).toBe("files:read");
    expect(ready).toMatchObject({
      name: "acme-files",
      label: "Acme Files",
      preset: null,
      projectConnectorId: connector.id,
      resource: fake.resource,
      state: "ready",
      scopes: ["files:read"],
    });
  });

  test("a name other than the connector id is refused", async () => {
    const { owner, projectId } = await setUp("pc-oauth-name");

    const { error } = await connections(projectId).post(
      { preset: "acme-files", name: "other" },
      browser(owner),
    );

    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 422,
      value: { code: "MANAGED_CONNECTION_NAME_INVALID" },
    });
  });

  test("a push that changes the scopes requires a reconnect, which signs in to the new definition", async () => {
    const { owner, projectId } = await setUp("pc-oauth-reconnect");
    fake.scopes = ["files:read", "files:write"];
    const ready = await signInToReady(owner, projectId);

    const unchanged = await unwrapAsync(
      apiClient.api.projects({ projectId }).connectors.put(
        {
          connectors: [
            asConnector({
              ...definition(["files:read"]),
              label: "Acme Files (renamed)",
            }),
          ],
        },
        { headers: owner.authHeaders },
      ),
    );
    const pushed = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors.put(
          {
            connectors: [
              asConnector(definition(["files:read", "files:write"])),
            ],
          },
          { headers: owner.authHeaders },
        ),
    );
    const moved = await harness.getConnection(owner, projectId, ready.id);
    fake.reset();
    fake.scopes = ["files:read", "files:write"];
    const { pending, candidate } = await harness.reconnectToCandidate(
      owner,
      projectId,
      ready.id,
    );
    const confirmed = await unwrapAsync(
      connections(projectId)({ connectionId: ready.id }).candidate.confirm.post(
        {
          candidateId: candidate.id,
          fingerprint: candidate.fingerprint,
          expectedVersion: pending.version,
        },
        browser(owner),
      ),
    );

    expect(unchanged.reconnectRequired).toEqual([]);
    expect(pushed.reconnectRequired).toEqual([
      { connectionId: ready.id, connectorId: "acme-files" },
    ]);
    expect(moved).toMatchObject({
      state: "reconnect_required",
      reasonCode: "connector_definition_changed",
    });
    expect(fake.callsTo("authorize")[0]?.params["scope"]).toBe(
      "files:read files:write",
    );
    expect(confirmed).toMatchObject({
      state: "ready",
      reasonCode: null,
      scopes: ["files:read", "files:write"],
    });
    const reloaded = await appContext.managedConnectionRepo.findById(
      projectId,
      ready.id,
    );
    expect(reloaded && mcpConnectionServerOf(reloaded.server).scopes).toEqual([
      "files:read",
      "files:write",
    ]);
  });

  test("the CLI's loopback start takes the connector's option choices", async () => {
    const { owner, projectId, connector } = await setUp("pc-oauth-loopback");
    await removeUndecryptableSigningKeys();
    const minted = await app.handle(
      new Request("http://localhost/api/auth/token", {
        headers: owner.authHeaders,
      }),
    );
    const { token } = (await minted.json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };

    const refused = await connections(projectId).loopback.post(
      {
        preset: "acme-files",
        choices: { path: "nowhere" },
        redirectUri: "http://127.0.0.1:53682/callback",
      },
      { headers },
    );
    const started = await unwrapAsync(
      connections(projectId).loopback.post(
        {
          preset: "acme-files",
          choices: { path: "mcp" },
          redirectUri: "http://127.0.0.1:53682/callback",
        },
        { headers },
      ),
    );

    expect(refused.error?.value).toMatchObject({
      code: "MANAGED_CONNECTION_OPTION_INVALID",
    });
    const stored = await appContext.managedConnectionRepo.findById(
      projectId,
      started.connectionId,
    );
    expect(stored).toMatchObject({
      projectConnectorId: connector.id,
      optionChoices: { path: "mcp" },
      server: { resource: fake.resource },
    });
  });
});
