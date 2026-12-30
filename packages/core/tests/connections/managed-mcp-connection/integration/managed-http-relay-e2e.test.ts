/**
 * HTTP connections (ADR 0040) end to end: a fake REST API on a loopback
 * listener, a real HTTP key connection row whose key comes from a project
 * secret, a claimed run launched against it, and the relay served on a real
 * loopback listener. The worker's own MCP clients talk to the relay: the
 * designer's tool lister and the `mcp_tool` step's caller, both over
 * `mcp-transport.ts`.
 *
 * Covers listing (a read-only connection hides writes), a call whose data is
 * labelled untrusted and has the key redacted, a 422 as an `isError` result
 * with the API's message (never a 502), a 401 with the fixed message and a
 * `key_rejected` event, a timeout, a redirect that isn't followed and a base
 * URL on a private address that is refused.
 */
import os from "node:os";
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { SdkMcpToolCaller, SdkMcpToolLister } from "@scarn/worker";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { HttpConnectionDefinition } from "@/connections/managed-mcp-connection/contracts/http-connection-definition";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import type { ManagedHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import {
  keyRejectedMessage,
  UNTRUSTED_DATA_LINE,
} from "@/connections/managed-mcp-connection/infra/http-mcp-adapter";
import { REDACTED } from "@/connections/managed-mcp-connection/infra/http-mcp-redaction";
import { getDb } from "@/lib/db";
import { managedConnectionEvents } from "@/lib/db/schema";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";
import { createRelayTestClient } from "./managed-mcp-relay-test-support";

const HTTP_TIMEOUT_MS = 1_000;
const SLOW_API_MS = 3_000;
const CALL_TIMEOUT_MS = 15_000;

type ApiCall = {
  method: string;
  path: string;
  headers: Headers;
  query: URLSearchParams;
};

/** A REST API on loopback whose answers depend on the invoice id asked for. */
const startFakeApi = () => {
  const calls: ApiCall[] = [];
  const redirectTarget = { origin: "" };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request): Promise<Response> => {
      const url = new URL(request.url);
      calls.push({
        method: request.method,
        path: url.pathname,
        headers: new Headers(request.headers),
        query: new URLSearchParams(url.search),
      });
      const key =
        request.headers.get("x-api-key") ??
        url.searchParams.get("api_key") ??
        "";
      if (request.method === "GET" && url.pathname === "/v1/invoices") {
        return Response.json({
          data: [{ id: "in_1", amount: 1200 }],
          has_more: false,
          echoedKey: key,
        });
      }
      if (request.method === "POST" && url.pathname.endsWith("/refunds")) {
        return Response.json(
          { error: { message: "amount must be positive" } },
          { status: 422 },
        );
      }
      if (url.pathname === "/v1/invoices/revoked") {
        return Response.json(
          { error: `key ${key} was revoked by the API` },
          { status: 401 },
        );
      }
      if (url.pathname === "/v1/invoices/slow") {
        await Bun.sleep(SLOW_API_MS);
        return Response.json({ id: "slow" });
      }
      if (url.pathname === "/v1/invoices/moved") {
        return new Response(null, {
          status: 302,
          headers: { location: `${redirectTarget.origin}/v1/landing` },
        });
      }
      return Response.json({ id: url.pathname }, { status: 200 });
    },
  });
  const origin = `http://127.0.0.1:${String(server.port)}`;
  redirectTarget.origin = origin;
  return { server, origin, calls };
};

/** The API listener in front of the app, recording every relay answer's status. */
const startAppListener = () => {
  const appRef: {
    current: ((request: Request) => Promise<Response>) | null;
  } = { current: null };
  const relayStatuses: number[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    fetch: async (request) => {
      const response = await (appRef.current?.(request) ??
        Promise.resolve(new Response(null, { status: 503 })));
      if (new URL(request.url).pathname.startsWith("/api/mcp-relay/")) {
        relayStatuses.push(response.status);
      }
      return response;
    },
  });
  return {
    server,
    appRef,
    relayStatuses,
    origin: `http://127.0.0.1:${String(server.port)}`,
  };
};

const operations: HttpConnectionDefinition["operations"] = [
  {
    name: "list_invoices",
    description: "List invoices, newest first.",
    method: "GET",
    path: "/invoices",
  },
  {
    name: "get_invoice",
    description: "Get one invoice by its id.",
    method: "GET",
    path: "/invoices/{invoiceId}",
    params: { path: { invoiceId: { type: "string" } } },
  },
  {
    name: "refund_invoice",
    description: "Refund part or all of a paid invoice.",
    method: "POST",
    path: "/invoices/{invoiceId}/refunds",
    params: { path: { invoiceId: { type: "string" } } },
    body: {
      contentType: "application/json",
      schema: {
        type: "object",
        properties: { amount: { type: "integer" } },
        required: ["amount"],
      },
    },
  },
];

describe("HTTP connections through the relay, called by the worker's MCP clients", () => {
  const api = startFakeApi();
  const listener = startAppListener();
  const harness = createManagedConnectionHarness({
    appUrl: listener.origin,
    loopbackOrigins: [api.origin],
    httpAdapter: (guards) =>
      new GuardedHttpMcpAdapter({ guards, timeoutMs: HTTP_TIMEOUT_MS }),
  });
  listener.appRef.current = (request) =>
    harness.handleWithBackgroundTasks(request);
  const { apiClient, appContext, logs } = harness;
  const { launchIn } = createRelayTestClient(harness);
  const caller = new SdkMcpToolCaller();
  const lister = new SdkMcpToolLister({ repoRoot: os.tmpdir() });

  afterEach(async () => {
    await harness.settleBackgroundTasks();
    api.calls.length = 0;
    listener.relayStatuses.length = 0;
  });

  afterAll(async () => {
    await api.server.stop(true);
    await listener.server.stop(true);
    await harness.fake.stop();
  });

  /**
   * A new project holding the API key as a secret, its "acme" HTTP key
   * connection to `baseUrl`, and a claimed run launched against it.
   */
  const launchAcme = async (
    label: string,
    options: {
      readOnly?: boolean;
      baseUrl?: string;
      keyInQuery?: boolean;
    } = {},
  ) => {
    const apiKey = `acme-key-${crypto.randomUUID()}`;
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "ACME_API_KEY", value: apiKey },
          { headers: owner.authHeaders },
        ),
    );
    const baseUrl = options.baseUrl ?? `${api.origin}/v1`;
    const server: ManagedHttpConnectionServer = {
      kind: "http",
      resource: baseUrl,
      definition: {
        baseUrl,
        operations,
        requestTool: false,
        readOnly: options.readOnly ?? false,
        ...(options.keyInQuery ? { authQuery: { api_key: "{token}" } } : {}),
      },
    };
    const connection = ManagedConnectionEntity.create({
      projectId,
      name: "acme",
      label: "Acme",
      preset: null,
      server,
      now: harness.clock.now(),
    }).useKey({
      method: "custom",
      optionChoices: {},
      keyFields: { token: { project: "ACME_API_KEY" } },
      keyHeaders: options.keyInQuery ? {} : { "X-Api-Key": "{token}" },
      server,
      savedByUserId: owner.userId as UuidV7,
      now: harness.clock.now(),
    });
    await appContext.managedConnectionRepo.insert(connection);
    const launched = await launchIn(owner, projectId, ["acme"], {
      acme: baseUrl,
    });
    const entry = launched.entries["acme"];
    if (!entry) throw new Error("expected an acme entry");
    return { apiKey, connectionId: connection.id, entry };
  };

  const remoteServer = (entry: { relayUrl: string; capability: string }) => ({
    type: "remote" as const,
    url: entry.relayUrl,
    headers: { Authorization: `Bearer ${entry.capability}` },
    oauth: false as const,
  });

  const listTools = async (entry: { relayUrl: string; capability: string }) =>
    await lister.listTools({
      server: {
        name: "acme",
        source: ".opencode/opencode.json",
        transport: "remote",
        config: remoteServer(entry),
        requiredEnv: [],
        inlineSecrets: [],
        shadowed: [],
      },
      env: {},
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });

  /** One `mcp_tool` step call through the relay, as the worker makes it. */
  const callTool = async (
    entry: { relayUrl: string; capability: string },
    tool: string,
    args: Record<string, string | Record<string, number>> = {},
  ) =>
    await caller.call({
      server: remoteServer(entry),
      placement: { kind: "host", workspaceDir: os.tmpdir() },
      tool,
      args,
      env: {},
      timeoutMs: CALL_TIMEOUT_MS,
      signal: new AbortController().signal,
    });

  const textOf = (outcome: Awaited<ReturnType<typeof callTool>>) => {
    if (outcome.status !== "ok" && outcome.status !== "tool_error") {
      throw new Error(`expected a tool result, got ${JSON.stringify(outcome)}`);
    }
    return outcome.content
      .map((block) => (typeof block["text"] === "string" ? block["text"] : ""))
      .join("\n");
  };

  const eventsOf = async (connectionId: UuidV7) =>
    await getDb()
      .select()
      .from(managedConnectionEvents)
      .where(eq(managedConnectionEvents.connectionId, connectionId));

  const expectNoServerErrors = () => {
    expect(listener.relayStatuses.length).toBeGreaterThan(0);
    expect(listener.relayStatuses.filter((status) => status >= 500)).toEqual(
      [],
    );
  };

  test("a read-only connection lists only its read operations and refuses a write", async () => {
    const { entry } = await launchAcme("http-e2e-read-only", {
      readOnly: true,
    });

    const tools = await listTools(entry);

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_invoice",
      "list_invoices",
    ]);
    const refused = await callTool(entry, "refund_invoice", {
      invoiceId: "in_1",
      body: { amount: 5 },
    });
    expect(refused.status).toBe("tool_error");
    expect(textOf(refused)).toContain("this connection is read-only");
    expect(api.calls).toEqual([]);
  });

  test("a call sends the key, labels the data untrusted and redacts the key", async () => {
    const { apiKey, entry } = await launchAcme("http-e2e-call");

    const tools = await listTools(entry);
    const outcome = await callTool(entry, "list_invoices");

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_invoice",
      "list_invoices",
      "refund_invoice",
    ]);
    expect(outcome.status).toBe("ok");
    const text = textOf(outcome);
    expect(text.startsWith(UNTRUSTED_DATA_LINE("Acme"))).toBe(true);
    expect(text).toContain("HTTP 200");
    expect(text).toContain("in_1");
    expect(text).toContain(REDACTED);
    expect(text).not.toContain(apiKey);
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]).toMatchObject({ method: "GET", path: "/v1/invoices" });
    expect(api.calls[0]?.headers.get("x-api-key")).toBe(apiKey);
    expect(logs.join("\n")).not.toContain(apiKey);
    expectNoServerErrors();
  });

  test("a query-string key is sent as a query parameter and redacted", async () => {
    const { apiKey, entry } = await launchAcme("http-e2e-query-key", {
      keyInQuery: true,
    });

    const outcome = await callTool(entry, "list_invoices");

    expect(outcome.status).toBe("ok");
    const text = textOf(outcome);
    expect(text).toContain("in_1");
    expect(text).toContain(REDACTED);
    expect(text).not.toContain(apiKey);
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.query.get("api_key")).toBe(apiKey);
    expect(api.calls[0]?.headers.get("x-api-key")).toBeNull();
    expect(logs.join("\n")).not.toContain(apiKey);
    expectNoServerErrors();
  });

  test("a 422 is an isError result with the API's message, not a 502", async () => {
    const { entry } = await launchAcme("http-e2e-422");

    const outcome = await callTool(entry, "refund_invoice", {
      invoiceId: "in_1",
      body: { amount: -5 },
    });

    expect(outcome.status).toBe("tool_error");
    const text = textOf(outcome);
    expect(text).toContain("HTTP 422");
    expect(text).toContain("amount must be positive");
    expect(api.calls.map((call) => call.method)).toEqual(["POST"]);
    expectNoServerErrors();
  });

  test("a 401 is the fixed message and records key_rejected", async () => {
    const { apiKey, connectionId, entry } = await launchAcme("http-e2e-401");

    const outcome = await callTool(entry, "get_invoice", {
      invoiceId: "revoked",
    });

    expect(outcome.status).toBe("tool_error");
    const text = textOf(outcome);
    expect(text).toContain(keyRejectedMessage("Acme"));
    expect(text).not.toContain("revoked by the API");
    expect(text).not.toContain(apiKey);
    const events = await eventsOf(connectionId);
    expect(events.map((event) => event.type)).toContain("key_rejected");
    expect(JSON.stringify(events)).not.toContain(apiKey);
    expect(api.calls).toHaveLength(1);
    expectNoServerErrors();
  });

  test(
    "an API that doesn't answer in time is an isError result",
    async () => {
      const { entry } = await launchAcme("http-e2e-timeout");

      const outcome = await callTool(entry, "get_invoice", {
        invoiceId: "slow",
      });

      expect(outcome.status).toBe("tool_error");
      expect(textOf(outcome)).toContain("Acme didn't answer within 1s.");
      expectNoServerErrors();
    },
    CALL_TIMEOUT_MS,
  );

  test("a redirect is an isError result and isn't followed", async () => {
    const { entry } = await launchAcme("http-e2e-redirect");

    const outcome = await callTool(entry, "get_invoice", {
      invoiceId: "moved",
    });

    expect(outcome.status).toBe("tool_error");
    expect(textOf(outcome)).toContain(
      "Acme answered with a redirect, which isn't followed.",
    );
    expect(api.calls.map((call) => call.path)).toEqual(["/v1/invoices/moved"]);
    expectNoServerErrors();
  });

  test("a base URL on a private address is refused", async () => {
    const { entry } = await launchAcme("http-e2e-private", {
      baseUrl: "https://169.254.169.254/v1",
    });

    const outcome = await callTool(entry, "list_invoices");

    expect(outcome.status).toBe("tool_error");
    expect(textOf(outcome)).toContain(
      "Acme's address isn't allowed for this connection.",
    );
    expect(api.calls).toEqual([]);
    expectNoServerErrors();
  });
});
