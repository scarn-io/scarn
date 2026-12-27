/**
 * A catalog HTTP API connector (ADR 0040) saved as a key connection:
 * Healthchecks.io's connection is stored as an HTTP connection on its base
 * URL serving the catalog's operations, read-only until a save turns writes
 * on, and a save without `readOnly` keeps the current setting. A step
 * mounting the catalog handle launches against it, and the relay serves its
 * operations against the API with the project's key. The API is a fake
 * standing in for `healthchecks.io` behind the guards' transport.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { healthchecks, healthchecksConnector } from "@scarn/sdk/connectors";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import { getDb } from "@/lib/db";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";
import {
  createRelayTestClient,
  RELAY_PROTOCOL_VERSION,
  rpc,
} from "./managed-mcp-relay-test-support";

const BASE_URL = "https://healthchecks.io/api/v3";

/** The URL the catalog handle mounts, as a step would resolve it. */
const handleUrl = () => {
  if (healthchecks.type !== "remote") throw new Error("expected remote");
  return healthchecks.server.url;
};

type ApiCall = { method: string; url: string; apiKey: string | null };

/** Healthchecks.io's API on its real hostname, answering every request without a listener. */
class FakeHealthchecksApi {
  readonly calls: ApiCall[] = [];

  readonly resolveHost = (): Promise<readonly string[]> =>
    Promise.resolve(["93.184.215.14"]);

  readonly fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    this.calls.push({
      method: request.method,
      url: request.url,
      apiKey: request.headers.get("x-api-key"),
    });
    return Promise.resolve(
      Response.json({ checks: [{ name: "nightly-backup", status: "up" }] }),
    );
  }) as typeof fetch;
}

describe("a catalog HTTP API connector's key connection", () => {
  const api = new FakeHealthchecksApi();
  const harness = createManagedConnectionHarness({
    transport: api,
    httpAdapter: (guards) => new GuardedHttpMcpAdapter({ guards }),
  });
  const { apiClient, origin } = harness;
  const { launchIn, relay } = createRelayTestClient(harness);

  afterEach(async () => {
    await harness.settleBackgroundTasks();
    api.calls.length = 0;
  });

  afterAll(async () => {
    await harness.fake.stop();
  });

  const projectWithKey = async (label: string, key: string) => {
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "HEALTHCHECKS_API_KEY", value: key },
          { headers: owner.authHeaders },
        ),
    );
    return { owner, projectId };
  };

  const save = (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    extra: { readOnly?: boolean } = {},
  ) =>
    apiClient.api
      .projects({ projectId })
      .connectors({ connectorId: "healthchecks" })
      ["key-connection"].put(
        {
          method: "key",
          fields: { key: { project: "HEALTHCHECKS_API_KEY" } },
          ...extra,
        },
        { headers: { ...owner.authHeaders, origin } },
      );

  const storedServer = async (projectId: UuidV7) => {
    const stored = await harness.appContext.managedConnectionRepo.loadByName(
      projectId,
      "healthchecks",
      getDb(),
    );
    if (!stored) throw new Error("expected the healthchecks connection");
    return stored.server;
  };

  const toolNames = async (target: {
    relayUrl: string;
    capability: string;
  }) => {
    const initialized = await relay(target, {
      body: rpc(1, "initialize", {
        protocolVersion: RELAY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "catalog-http-test", version: "0" },
      }),
    });
    expect(initialized.status).toBe(200);
    const session = {
      "mcp-session-id": initialized.headers.get("mcp-session-id") ?? "",
    };
    const listed = await relay(target, {
      headers: session,
      body: rpc(2, "tools/list"),
    });
    const tools = (
      (await listed.json()) as { result: { tools: { name: string }[] } }
    ).result.tools.map(({ name }) => name);
    return { session, tools };
  };

  test("is stored as a read-only HTTP connection serving the catalog's operations", async () => {
    const { owner, projectId } = await projectWithKey(
      "catalog-http-save",
      `hc-${crypto.randomUUID()}`,
    );

    const saved = await unwrapAsync(save(owner, projectId));

    expect(saved).toMatchObject({
      name: "healthchecks",
      preset: "healthchecks",
      kind: "http",
      resource: BASE_URL,
      state: "ready",
      readOnly: true,
      http: { baseUrl: BASE_URL, requestTool: false, readOnly: true },
    });
    const server = await storedServer(projectId);
    expect(server).toMatchObject({
      kind: "http",
      resource: BASE_URL,
      definition: { baseUrl: BASE_URL, requestTool: false, readOnly: true },
    });
    expect(
      "definition" in server && server.definition.operations.map((o) => o.name),
    ).toEqual(
      healthchecksConnector.server.type === "http" &&
        healthchecksConnector.server.operations.map((o) => o.name),
    );
  });

  test("a save turns writes on, and a save without readOnly keeps them on", async () => {
    const { owner, projectId } = await projectWithKey(
      "catalog-http-writes",
      `hc-${crypto.randomUUID()}`,
    );
    await unwrapAsync(save(owner, projectId));

    const writable = await unwrapAsync(
      save(owner, projectId, { readOnly: false }),
    );
    const kept = await unwrapAsync(save(owner, projectId));

    expect(writable).toMatchObject({ readOnly: false, generation: 2 });
    expect(kept).toMatchObject({ readOnly: false, generation: 3 });
    expect(await storedServer(projectId)).toMatchObject({
      definition: { readOnly: false },
    });
  });

  test("readOnly on an MCP connector is a 422", async () => {
    const { owner, projectId } = await projectWithKey(
      "catalog-http-mcp-readonly",
      "unused",
    );

    const { error } = await apiClient.api
      .projects({ projectId })
      .connectors({ connectorId: "datadog" })
      ["key-connection"].put(
        {
          method: "token",
          fields: { token: { project: "HEALTHCHECKS_API_KEY" } },
          readOnly: true,
        },
        { headers: { ...owner.authHeaders, origin } },
      );

    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 422,
      value: { code: "MANAGED_CONNECTION_READ_ONLY_UNSUPPORTED" },
    });
  });

  test("a step mounting the catalog handle launches and calls the API with the key", async () => {
    const key = `hc-${crypto.randomUUID()}`;
    const { owner, projectId } = await projectWithKey(
      "catalog-http-relay",
      key,
    );
    await unwrapAsync(save(owner, projectId));

    const launched = await launchIn(owner, projectId, ["healthchecks"], {
      healthchecks: `${handleUrl()}/`,
    });
    const entry = launched.entries["healthchecks"];
    if (!entry) throw new Error("expected a healthchecks entry");
    const { session, tools } = await toolNames(entry);
    const called = await relay(entry, {
      headers: session,
      body: rpc(3, "tools/call", { name: "list_checks", arguments: {} }),
    });

    expect(tools).toContain("list_checks");
    expect(tools).not.toContain("pause_check");
    expect(called.status).toBe(200);
    expect(await called.text()).toContain("nightly-backup");
    expect(api.calls).toEqual([
      { method: "GET", url: `${BASE_URL}/checks/`, apiKey: key },
    ]);
  });
});
