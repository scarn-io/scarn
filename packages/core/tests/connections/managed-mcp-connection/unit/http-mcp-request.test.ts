import { describe, expect } from "bun:test";
import type { HttpOperation } from "@scarn/sdk/connectors";
import {
  buildGenericRequest,
  buildOperationRequest,
} from "@/connections/managed-mcp-connection/infra/http-mcp-request";
import { concurrentTest } from "tests/utils";

const BASE = "https://api.acme.com/v1";
const noAuth = { headers: {}, query: {} };

const getInvoice: HttpOperation = {
  name: "get_invoice",
  description: "Get one invoice",
  method: "GET",
  path: "/invoices/{invoiceId}",
  params: {
    path: { invoiceId: { type: "string" } },
    query: { expand: { type: "array" }, limit: { type: "integer" } },
    header: { "X-Trace": { type: "string" } },
  },
};

const createRefund: HttpOperation = {
  name: "create_refund",
  description: "Refund an invoice",
  method: "POST",
  path: "/invoices/{invoiceId}/refunds",
  params: { path: { invoiceId: { type: "string" } } },
  body: { contentType: "application/json", schema: { type: "object" } },
};

const built = (result: ReturnType<typeof buildOperationRequest>) => {
  if (!result.ok) throw new Error(result.message);
  return result.request;
};

describe("buildOperationRequest", () => {
  concurrentTest("fills path, query and header parameters", () => {
    const request = built(
      buildOperationRequest(
        BASE,
        getInvoice,
        {
          invoiceId: "in_1",
          expand: ["lines", "tax"],
          limit: 5,
          "X-Trace": "t1",
        },
        noAuth,
      ),
    );
    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      "https://api.acme.com/v1/invoices/in_1?expand=lines&expand=tax&limit=5",
    );
    expect(request.headers["x-trace"]).toBe("t1");
    expect(request.body).toBeNull();
  });

  concurrentTest("percent-encodes path parameters", () => {
    const request = built(
      buildOperationRequest(BASE, getInvoice, { invoiceId: "a b?#é" }, noAuth),
    );
    expect(request.url).toBe(
      "https://api.acme.com/v1/invoices/a%20b%3F%23%C3%A9",
    );
  });

  concurrentTest("sends the body as JSON", () => {
    const request = built(
      buildOperationRequest(
        BASE,
        createRefund,
        { invoiceId: "in_1", body: { amount: 5 } },
        noAuth,
      ),
    );
    expect(request.url).toBe("https://api.acme.com/v1/invoices/in_1/refunds");
    expect(request.headers["content-type"]).toBe("application/json");
    expect(request.body).toBe('{"amount":5}');
  });

  concurrentTest.each([["../admin"], [".."], ["."], ["a/b"], ["a\\b"], [""]])(
    "refuses the path parameter %p",
    (invoiceId) => {
      expect(
        buildOperationRequest(BASE, getInvoice, { invoiceId }, noAuth).ok,
      ).toBe(false);
    },
  );

  concurrentTest("encodes an encoded slash rather than passing it", () => {
    const request = built(
      buildOperationRequest(BASE, getInvoice, { invoiceId: "%2F" }, noAuth),
    );
    expect(request.url).toBe("https://api.acme.com/v1/invoices/%252F");
  });

  concurrentTest("auth headers and query keys win over the agent's", () => {
    const request = built(
      buildOperationRequest(
        BASE,
        {
          ...getInvoice,
          params: {
            path: { invoiceId: { type: "string" } },
            query: { api_key: { type: "string" } },
            header: { "X-Api-Key": { type: "string" } },
          },
        },
        { invoiceId: "in_1", api_key: "agent", "X-Api-Key": "agent" },
        { headers: { "x-api-key": "real" }, query: { api_key: "realq" } },
      ),
    );
    expect(request.headers["x-api-key"]).toBe("real");
    expect(new URL(request.url).searchParams.getAll("api_key")).toEqual([
      "realq",
    ]);
  });
});

describe("buildGenericRequest", () => {
  const generic = (path: string, method = "GET") =>
    buildGenericRequest(BASE, { method, path }, noAuth);

  concurrentTest("builds a request under baseUrl", () => {
    const result = buildGenericRequest(
      BASE,
      { method: "POST", path: "/things", query: { a: 1 }, body: { b: 2 } },
      noAuth,
    );
    expect(result.ok && result.request.url).toBe(
      "https://api.acme.com/v1/things?a=1",
    );
    expect(result.ok && result.request.body).toBe('{"b":2}');
  });

  concurrentTest.each([
    ["/../admin"],
    ["/a/../../admin"],
    ["/a//b"],
    ["/a%2Fb"],
    ["/a%2e%2e/b"],
    ["https://evil.com/x"],
    ["//evil.com/x"],
    ["things"],
    ["/a?x=1"],
  ])("refuses %p", (path) => {
    expect(generic(path).ok).toBe(false);
  });
});
