import { describe, expect } from "bun:test";
import type { HttpOperation } from "@scarn/sdk/connectors";
import type { AnyJsonObject, AnyJsonValue } from "@/common/contracts/json";
import type { HttpConnectionDefinition } from "@/connections/managed-mcp-connection/contracts/http-connection-definition";
import { GuardedFetch } from "@/connections/managed-mcp-connection/infra/guarded-fetch";
import {
  keyRejectedMessage,
  serveHttpMcp,
  UNTRUSTED_DATA_LINE,
  type HttpMcpAdapterRequest,
} from "@/connections/managed-mcp-connection/infra/http-mcp-adapter";
import { concurrentTest } from "tests/utils";

const BASE = "https://api.acme.com/v1";
const KEY = "sk_live_s3cr3t+/=";
const QUERY_KEY = "qk_abc123";

const listInvoices: HttpOperation = {
  name: "list_invoices",
  description: "List invoices",
  method: "GET",
  path: "/invoices",
  params: { query: { limit: { type: "integer" } } },
};

const createRefund: HttpOperation = {
  name: "create_refund",
  description: "Refund an invoice",
  method: "POST",
  path: "/invoices/{invoiceId}/refunds",
  params: { path: { invoiceId: { type: "string" } } },
  body: { contentType: "application/json", schema: { type: "object" } },
};

const definition = (
  overrides: Partial<HttpConnectionDefinition> = {},
): HttpConnectionDefinition => ({
  baseUrl: BASE,
  operations: [listInvoices, createRefund],
  requestTool: false,
  readOnly: false,
  ...overrides,
});

type Sent = { url: string; method: string; headers: Headers; body: string };

const api = (respond: (sent: Sent) => Response | Promise<Response>) => {
  const sent: Sent[] = [];
  const fetchImpl = async (url: URL, init?: RequestInit) => {
    const request: Sent = {
      url: url.toString(),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
    };
    sent.push(request);
    return respond(request);
  };
  const guard = new GuardedFetch({
    allowedOrigins: ["https://api.acme.com"],
    resolveHost: () => Promise.resolve(["104.18.10.10"]),
    fetchImpl: fetchImpl as typeof fetch,
  });
  return { sent, guard };
};

const json = (
  value: AnyJsonValue,
  init: { status?: number; headers?: Record<string, string> } = {},
) =>
  new Response(JSON.stringify(value), {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });

const serve = (
  message: AnyJsonValue,
  options: Partial<HttpMcpAdapterRequest> & {
    respond?: (sent: Sent) => Response | Promise<Response>;
  } = {},
) => {
  const { respond = () => json({ ok: true }), ...rest } = options;
  const { sent, guard } = api(respond);
  const result = serveHttpMcp({
    label: "Acme",
    definition: definition(),
    auth: { headers: { authorization: `Bearer ${KEY}` }, query: {} },
    secretValues: [KEY],
    guard,
    signal: new AbortController().signal,
    method: "POST",
    headers: new Headers({ "content-type": "application/json" }),
    body: new TextEncoder().encode(JSON.stringify(message)),
    ...rest,
  });
  return { sent, result };
};

const call = (name: string, args: AnyJsonObject = {}) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name, arguments: args },
});

type RpcBody = {
  result?: {
    tools?: { name: string }[];
    content?: { text: string }[];
    isError?: boolean;
    capabilities?: unknown;
  };
  error?: { code: number; message: string };
};

const bodyOf = (body: string | null) => JSON.parse(body ?? "null") as RpcBody;
const textOf = (body: string | null) =>
  bodyOf(body).result?.content?.[0]?.text ?? "";

describe("serveHttpMcp transport", () => {
  concurrentTest(
    "initialize returns a session ID and only the tools capability",
    async () => {
      const { result } = serve({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {} },
      });
      const answer = await result;
      expect(answer.status).toBe(200);
      expect(answer.headers.get("mcp-session-id")).toMatch(/^[0-9a-f-]{36}$/u);
      expect(bodyOf(answer.body).result).toMatchObject({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
      });
    },
  );

  concurrentTest("notifications get 202 with no body", async () => {
    const answer = await serve({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }).result;
    expect(answer).toMatchObject({ status: 202, body: null });
  });

  concurrentTest("answers ping", async () => {
    const answer = await serve({ jsonrpc: "2.0", id: 7, method: "ping" })
      .result;
    expect(JSON.parse(answer.body ?? "")).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: {},
    });
  });

  concurrentTest("answers a batch, skipping notifications", async () => {
    const answer = await serve([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]).result;
    const responses = JSON.parse(answer.body ?? "") as { id: number }[];
    expect(responses.map((response) => response.id)).toEqual([1, 2]);
  });

  concurrentTest("DELETE ends the session with 204", async () => {
    const answer = await serve(null, { method: "DELETE", body: null }).result;
    expect(answer).toMatchObject({ status: 204, body: null });
  });

  concurrentTest("unknown methods get method not found", async () => {
    const answer = await serve({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/list",
    }).result;
    expect(answer.status).toBe(200);
    expect(bodyOf(answer.body).error?.code).toBe(-32601);
  });
});

describe("serveHttpMcp tools", () => {
  concurrentTest("lists operations and the request tool when on", async () => {
    const answer = await serve(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { definition: definition({ requestTool: true }) },
    ).result;
    expect(bodyOf(answer.body).result?.tools?.map((tool) => tool.name)).toEqual(
      ["list_invoices", "create_refund", "http_request"],
    );
  });

  concurrentTest(
    "a read-only connection neither lists nor calls write operations",
    async () => {
      const readOnly = definition({ readOnly: true, requestTool: true });
      const listed = await serve(
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        { definition: readOnly },
      ).result;
      expect(
        bodyOf(listed.body).result?.tools?.map((tool) => tool.name),
      ).toEqual(["list_invoices", "http_request"]);

      const { sent, result } = serve(
        call("create_refund", { invoiceId: "in_1", body: {} }),
        { definition: readOnly },
      );
      const called = await result;
      expect(called.status).toBe(200);
      expect(bodyOf(called.body).error?.message).toContain("read-only");

      const generic = serve(
        call("http_request", { method: "POST", path: "/x" }),
        { definition: readOnly },
      );
      expect(bodyOf((await generic.result).body).error).toBeDefined();
      expect([...sent, ...generic.sent]).toEqual([]);
    },
  );

  concurrentTest("calls an operation and labels the result", async () => {
    const { sent, result } = serve(call("list_invoices", { limit: 2 }), {
      respond: () => json({ data: [1, 2] }),
    });
    const answer = await result;
    expect(sent[0]?.url).toBe(`${BASE}/invoices?limit=2`);
    expect(sent[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    const text = textOf(answer.body);
    expect(text.split("\n")[0]).toBe(UNTRUSTED_DATA_LINE("Acme"));
    expect(text).toContain("HTTP 200");
    expect(text).toContain('{"data":[1,2]}');
    expect(bodyOf(answer.body).result?.isError).toBeUndefined();
    expect(answer.keyRejected).toBe(false);
  });

  concurrentTest("keeps the Link header", async () => {
    const answer = await serve(call("list_invoices"), {
      respond: () =>
        json([], {
          headers: { link: `<${BASE}/invoices?page=2>; rel="next"` },
        }),
    }).result;
    expect(textOf(answer.body)).toContain(
      `Link: <${BASE}/invoices?page=2>; rel="next"`,
    );
  });

  concurrentTest("sends a generic request under baseUrl", async () => {
    const { sent, result } = serve(
      call("http_request", { method: "GET", path: "/things", query: { a: 1 } }),
      { definition: definition({ requestTool: true }) },
    );
    await result;
    expect(sent[0]?.url).toBe(`${BASE}/things?a=1`);
  });
});

describe("serveHttpMcp errors", () => {
  concurrentTest.each([
    ["an unknown tool", call("nope")],
    ["a missing argument", call("create_refund", { body: {} })],
    ["a wrong type", call("list_invoices", { limit: "five" })],
    ["an extra argument", call("list_invoices", { other: 1 })],
    [
      "a path parameter that escapes",
      call("create_refund", { invoiceId: "..", body: {} }),
    ],
  ])("%s is a JSON-RPC error with HTTP 200", async (_, message) => {
    const { sent, result } = serve(message);
    const answer = await result;
    expect(answer.status).toBe(200);
    expect(bodyOf(answer.body).error?.code).toBe(-32602);
    expect(sent).toEqual([]);
  });

  concurrentTest("an API 422 is isError with status and body", async () => {
    const answer = await serve(
      call("create_refund", { invoiceId: "in_1", body: { amount: -1 } }),
      {
        respond: () =>
          json({ error: "amount must be positive" }, { status: 422 }),
      },
    ).result;
    expect(answer.status).toBe(200);
    expect(bodyOf(answer.body).result?.isError).toBe(true);
    expect(textOf(answer.body)).toContain("HTTP 422");
    expect(textOf(answer.body)).toContain("amount must be positive");
  });

  concurrentTest("a 403 is an ordinary isError", async () => {
    const answer = await serve(call("list_invoices"), {
      respond: () => json({ error: "forbidden scope" }, { status: 403 }),
    }).result;
    expect(bodyOf(answer.body).result?.isError).toBe(true);
    expect(textOf(answer.body)).toContain("forbidden scope");
    expect(answer.keyRejected).toBe(false);
  });

  concurrentTest(
    "a 401 is a fixed message, never the API's body, and flags the key",
    async () => {
      const answer = await serve(call("list_invoices"), {
        respond: () => json({ error: "bad key detail" }, { status: 401 }),
      }).result;
      expect(answer.status).toBe(200);
      expect(bodyOf(answer.body).result?.isError).toBe(true);
      expect(textOf(answer.body)).toContain(keyRejectedMessage("Acme"));
      expect(textOf(answer.body)).not.toContain("bad key detail");
      expect(answer.keyRejected).toBe(true);
    },
  );

  concurrentTest("a timeout names the label and the limit", async () => {
    const answer = await serve(call("list_invoices"), {
      timeoutMs: 20,
      respond: () => new Promise<Response>(() => undefined),
    }).result;
    expect(answer.status).toBe(200);
    expect(bodyOf(answer.body).result?.isError).toBe(true);
    expect(textOf(answer.body)).toContain("Acme didn't answer within 0s");
  });

  concurrentTest("an unreachable API is isError", async () => {
    const answer = await serve(call("list_invoices"), {
      respond: () =>
        Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" })),
    }).result;
    expect(bodyOf(answer.body).result?.isError).toBe(true);
    expect(textOf(answer.body)).toContain("Acme couldn't be reached");
  });

  concurrentTest("a redirect is not followed", async () => {
    const { sent, result } = serve(call("list_invoices"), {
      respond: () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.com" },
        }),
    });
    const answer = await result;
    expect(sent).toHaveLength(1);
    expect(textOf(answer.body)).toContain("redirect");
  });
});

describe("serveHttpMcp redaction", () => {
  const withQueryKey = {
    auth: { headers: {}, query: { api_key: QUERY_KEY } },
    secretValues: [QUERY_KEY, KEY],
  };

  concurrentTest(
    "redacts query keys from echoed URLs and results",
    async () => {
      const { sent, result } = serve(call("list_invoices"), {
        ...withQueryKey,
        respond: (request) => json({ echo: request.url, key: KEY }),
      });
      const answer = await result;
      expect(sent[0]?.url).toBe(`${BASE}/invoices?api_key=${QUERY_KEY}`);
      expect(answer.body).not.toContain(QUERY_KEY);
      expect(answer.body).not.toContain(KEY);
      expect(answer.body).not.toContain(encodeURIComponent(KEY));
      expect(answer.body).toContain("[redacted]");
    },
  );

  concurrentTest("redacts keys from error text", async () => {
    const answer = await serve(call("list_invoices"), {
      ...withQueryKey,
      respond: () => new Promise<Response>(() => undefined),
      timeoutMs: 10,
    }).result;
    expect(textOf(answer.body)).toContain("api_key=[redacted]");
    expect(answer.body).not.toContain(QUERY_KEY);
  });

  concurrentTest("redacts keys from a 5xx body", async () => {
    const answer = await serve(call("list_invoices"), {
      ...withQueryKey,
      respond: () =>
        new Response(`upstream failed for key ${QUERY_KEY}`, { status: 500 }),
    }).result;
    expect(bodyOf(answer.body).result?.isError).toBe(true);
    expect(answer.body).not.toContain(QUERY_KEY);
  });
});
