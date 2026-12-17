/**
 * Key connections (ADR 0035) through the relay and the tool listing: the
 * provider is reached at the connection's own URL (a non-default Datadog
 * site, or a custom URL) with the headers its method fills from project
 * secrets, and no secret value ever comes back. A step mounting the
 * catalog handle (the default site's URL) registers against a connection on
 * another site and still reaches that site; a custom connection's URL must
 * match exactly. Saving a new method bumps
 * the generation, so a run launched on the old one is refused and its seal
 * fails.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { managedConnectionEvents } from "@/lib/db/schema";
import {
  FAKE_PROVIDER_TOOL,
  FakeProviderMcp,
} from "tests/connections/support/fake-provider-mcp";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { authorityLost } from "./managed-authority-seal-test-support";
import { createManagedConnectionHarness } from "./managed-connection-test-support";
import {
  createRelayTestClient,
  RELAY_PROTOCOL_VERSION,
  rpc,
} from "./managed-mcp-relay-test-support";

const DEFAULT_SITE_URL = "https://mcp.datadoghq.com/v1/mcp";
const US5_URL = "https://mcp.us5.datadoghq.com/v1/mcp";
const CUSTOM_URL = "https://mcp.acme.example/mcp";

describe("key connections through the relay", () => {
  const provider = new FakeProviderMcp();
  const harness = createManagedConnectionHarness({ transport: provider });
  const { apiClient, origin, app, logs } = harness;
  const { launchIn, relay } = createRelayTestClient(harness);

  afterEach(async () => {
    await harness.settleBackgroundTasks();
    provider.reset();
  });

  afterAll(async () => {
    await harness.fake.stop();
  });

  const secretValues: string[] = [];

  /** A new owner and project holding `secrets` (name → value). */
  const projectWith = async (
    label: string,
    secrets: Readonly<Record<string, string>>,
  ) => {
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    for (const [name, value] of Object.entries(secrets)) {
      secretValues.push(value);
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .secrets.post({ name, value }, { headers: owner.authHeaders }),
      );
    }
    return { owner, projectId };
  };

  const saveDatadog = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    body: {
      method: string;
      optionChoices?: Record<string, string>;
      fields: Record<string, { project: string }>;
    },
  ) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors({ connectorId: "datadog" })
        ["key-connection"].put(body, {
          headers: { ...owner.authHeaders, origin },
        }),
    );

  const entryOf = (
    launched: Awaited<ReturnType<typeof launchIn>>,
    key: string,
  ) => {
    const entry = launched.entries[key];
    if (!entry) throw new Error(`expected a ${key} entry`);
    return entry;
  };

  const initialize = async (target: { relayUrl: string; capability: string }) =>
    await relay(target, {
      body: rpc(1, "initialize", {
        protocolVersion: RELAY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "key-relay-test", version: "0" },
      }),
    });

  /** initialize, tools/list and tools/call through the relay; every response body. */
  const listAndCall = async (target: {
    relayUrl: string;
    capability: string;
  }) => {
    const initialized = await initialize(target);
    expect(initialized.status).toBe(200);
    const session = {
      "mcp-session-id": initialized.headers.get("mcp-session-id") ?? "",
    };
    const listed = await relay(target, {
      headers: session,
      body: rpc(2, "tools/list"),
    });
    const called = await relay(target, {
      headers: session,
      body: rpc(3, "tools/call", {
        name: FAKE_PROVIDER_TOOL,
        arguments: { query: "status:error" },
      }),
    });
    expect(listed.status).toBe(200);
    expect(called.status).toBe(200);
    const bodies = [
      await initialized.text(),
      await listed.text(),
      await called.text(),
    ];
    expect(JSON.parse(bodies[1] ?? "")).toMatchObject({
      result: { tools: [{ name: FAKE_PROVIDER_TOOL }] },
    });
    expect(JSON.parse(bodies[2] ?? "")).toMatchObject({
      result: {
        content: [{ type: "text", text: `called ${FAKE_PROVIDER_TOOL}` }],
      },
    });
    return bodies;
  };

  /** What `launching` was refused with; fails the test when it registers. */
  const refusalOf = async (launching: Promise<object>) => {
    try {
      await launching;
    } catch (error) {
      return error;
    }
    throw new Error("expected the launch to be refused");
  };

  const listToolsRoute = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    connectionId: string,
  ) => {
    const response = await app.handle(
      new Request(
        `http://localhost/api/projects/${projectId}/mcp-connections/${connectionId}/tools`,
        { headers: owner.authHeaders },
      ),
    );
    expect(response.status).toBe(200);
    return await response.text();
  };

  const eventsOf = async (connectionId: string) =>
    await getDb()
      .select()
      .from(managedConnectionEvents)
      .where(eq(managedConnectionEvents.connectionId, connectionId as UuidV7));

  const expectNoSecretIn = (texts: readonly string[]) => {
    const all = [...texts, ...logs].join("\n");
    for (const value of secretValues) {
      expect(all).not.toContain(value);
    }
  };

  test("a token connection on US5 reaches US5's URL with the project's token", async () => {
    const token = `dd-token-${crypto.randomUUID()}`;
    const { owner, projectId } = await projectWith("key-relay-token", {
      DD_ACCESS_TOKEN: token,
    });
    const saved = await saveDatadog(owner, projectId, {
      method: "token",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    });
    expect(saved).toMatchObject({ resource: US5_URL, state: "ready" });

    const launched = await launchIn(owner, projectId, ["datadog"], {
      datadog: US5_URL,
    });
    const bodies = await listAndCall(entryOf(launched, "datadog"));
    const toolsBody = await listToolsRoute(owner, projectId, saved.id);

    expect(provider.calls.length).toBeGreaterThanOrEqual(3);
    for (const call of provider.calls) {
      expect(call.url).toBe(US5_URL);
      expect(call.headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(call.headers.get("dd-api-key")).toBeNull();
    }
    expect(provider.callsTo("tools/call")).toHaveLength(1);
    expect(JSON.parse(toolsBody)).toMatchObject({
      tools: [{ name: FAKE_PROVIDER_TOOL }],
    });
    expectNoSecretIn([
      ...bodies,
      toolsBody,
      JSON.stringify(await eventsOf(saved.id)),
    ]);
  });

  test("the catalog handle's default-site URL registers against a US5 connection and relays to US5", async () => {
    const token = `dd-token-${crypto.randomUUID()}`;
    const { owner, projectId } = await projectWith("key-relay-catalog-handle", {
      DD_ACCESS_TOKEN: token,
    });
    await saveDatadog(owner, projectId, {
      method: "token",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    });

    const launched = await launchIn(owner, projectId, ["datadog"], {
      datadog: DEFAULT_SITE_URL,
    });
    await listAndCall(entryOf(launched, "datadog"));

    expect(provider.calls.length).toBeGreaterThanOrEqual(3);
    for (const call of provider.calls) {
      expect(call.url).toBe(US5_URL);
      expect(call.headers.get("authorization")).toBe(`Bearer ${token}`);
    }
  });

  test("a catalog connection still refuses a URL its connector can't reach", async () => {
    const { owner, projectId } = await projectWith("key-relay-catalog-other", {
      DD_ACCESS_TOKEN: `dd-token-${crypto.randomUUID()}`,
    });
    await saveDatadog(owner, projectId, {
      method: "token",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    });

    const refused = await refusalOf(
      launchIn(owner, projectId, ["datadog"], {
        datadog: CUSTOM_URL,
      }),
    );

    expect(refused).toMatchObject({
      code: "SCARN_MCP_CONNECTION_AUTH_INVALID",
      meta: { key: "datadog", connection: "datadog", expectedUrl: US5_URL },
    });
    expect(provider.calls).toHaveLength(0);
  });

  test("a custom connection refuses any URL but its own, even a catalog connector's", async () => {
    const { owner, projectId } = await projectWith(
      "key-relay-custom-mismatch",
      {
        ACME_TOKEN: `acme-${crypto.randomUUID()}`,
      },
    );
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["custom-key-connections"]({ name: "acme" })
        .put(
          {
            label: "Acme",
            url: CUSTOM_URL,
            headers: { "X-Api-Key": "{token}" },
            fields: { token: { project: "ACME_TOKEN" } },
          },
          { headers: { ...owner.authHeaders, origin } },
        ),
    );

    const refused = await refusalOf(
      launchIn(owner, projectId, ["acme"], {
        acme: DEFAULT_SITE_URL,
      }),
    );

    expect(refused).toMatchObject({
      code: "SCARN_MCP_CONNECTION_AUTH_INVALID",
      meta: { key: "acme", connection: "acme", expectedUrl: CUSTOM_URL },
    });
    expect(provider.calls).toHaveLength(0);
  });

  test("a keys connection sends DD-API-KEY and DD-APPLICATION-KEY and no bearer", async () => {
    const apiKey = `dd-api-${crypto.randomUUID()}`;
    const appKey = `dd-app-${crypto.randomUUID()}`;
    const { owner, projectId } = await projectWith("key-relay-keys", {
      DD_API_KEY: apiKey,
      DD_APPLICATION_KEY: appKey,
    });
    const saved = await saveDatadog(owner, projectId, {
      method: "keys",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: {
        apiKey: { project: "DD_API_KEY" },
        appKey: { project: "DD_APPLICATION_KEY" },
      },
    });

    const launched = await launchIn(owner, projectId, ["datadog"], {
      datadog: US5_URL,
    });
    const bodies = await listAndCall(entryOf(launched, "datadog"));

    expect(provider.callsTo("tools/call")).toHaveLength(1);
    for (const call of provider.calls) {
      expect(call.url).toBe(US5_URL);
      expect(call.headers.get("dd-api-key")).toBe(apiKey);
      expect(call.headers.get("dd-application-key")).toBe(appKey);
      expect(call.headers.get("authorization")).toBeNull();
    }
    expectNoSecretIn([...bodies, JSON.stringify(await eventsOf(saved.id))]);
  });

  test("a custom key connection reaches its URL with its header template filled", async () => {
    const token = `acme-${crypto.randomUUID()}`;
    const { owner, projectId } = await projectWith("key-relay-custom", {
      ACME_TOKEN: token,
    });
    const saved = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["custom-key-connections"]({ name: "acme" })
        .put(
          {
            label: "Acme",
            url: CUSTOM_URL,
            headers: { "X-Api-Key": "key={token}" },
            fields: { token: { project: "ACME_TOKEN" } },
          },
          { headers: { ...owner.authHeaders, origin } },
        ),
    );

    const launched = await launchIn(owner, projectId, ["acme"], {
      acme: CUSTOM_URL,
    });
    const bodies = await listAndCall(entryOf(launched, "acme"));
    const toolsBody = await listToolsRoute(owner, projectId, saved.id);

    expect(provider.callsTo("tools/list")).toHaveLength(2);
    for (const call of provider.calls) {
      expect(call.url).toBe(CUSTOM_URL);
      expect(call.headers.get("x-api-key")).toBe(`key=${token}`);
      expect(call.headers.get("authorization")).toBeNull();
    }
    expectNoSecretIn([...bodies, toolsBody]);
  });

  test("changing the method bumps generation: the old run is refused and its seal fails", async () => {
    const { owner, projectId } = await projectWith("key-relay-generation", {
      DD_ACCESS_TOKEN: `dd-token-${crypto.randomUUID()}`,
      DD_API_KEY: `dd-api-${crypto.randomUUID()}`,
      DD_APPLICATION_KEY: `dd-app-${crypto.randomUUID()}`,
    });
    await saveDatadog(owner, projectId, {
      method: "token",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    });
    const launched = await launchIn(owner, projectId, ["datadog"], {
      datadog: US5_URL,
    });
    const target = entryOf(launched, "datadog");
    const initialized = await initialize(target);
    expect(initialized.status).toBe(200);
    await initialized.text();
    await harness.settleBackgroundTasks();

    const switched = await saveDatadog(owner, projectId, {
      method: "keys",
      optionChoices: { site: "us5.datadoghq.com" },
      fields: {
        apiKey: { project: "DD_API_KEY" },
        appKey: { project: "DD_APPLICATION_KEY" },
      },
    });
    expect(switched.generation).toBe(2);
    provider.reset();

    const refused = await relay(target, { body: rpc(2, "tools/list") });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "MANAGED_CONNECTION_AUTHORITY_LOST",
      meta: { reason: "replaced" },
    });
    expect(provider.calls).toHaveLength(0);

    const sealed = await unwrapAsync(
      apiClient.api["task-runs"]({
        taskRunId: launched.taskRunId,
      }).completions.post(
        {
          claimToken: launched.claimToken,
          status: "succeeded",
          resultJson: { done: true },
          errorJson: null,
        },
        { headers: owner.authHeaders },
      ),
    );
    expect(sealed).toMatchObject({
      status: "failed",
      errorJson: authorityLost("replaced"),
    });
  }, 30_000);
});
