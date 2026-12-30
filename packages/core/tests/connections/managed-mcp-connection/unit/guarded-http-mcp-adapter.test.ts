/**
 * HTTP connections (ADR 0040) in the managed connection wiring: the guard
 * reaches only the base URL's origin, and `tools/list` is answered from the
 * stored operations without any network call.
 */
import { describe, expect } from "bun:test";
import type { HttpOperation } from "@scarn/sdk/connectors";
import type { HttpConnectionDefinition } from "@/connections/managed-mcp-connection/contracts/http-connection-definition";
import type { ManagedHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import { ManagedConnectionGuards } from "@/connections/managed-mcp-connection/infra/managed-connection-guards";
import { concurrentTest } from "tests/utils";

const listInvoices: HttpOperation = {
  name: "list_invoices",
  description: "List invoices",
  method: "GET",
  path: "/invoices",
};

const createRefund: HttpOperation = {
  name: "create_refund",
  description: "Refund an invoice",
  method: "POST",
  path: "/invoices/{invoiceId}/refunds",
  params: { path: { invoiceId: { type: "string" } } },
};

const httpServer = (
  overrides: Partial<HttpConnectionDefinition> = {},
): ManagedHttpConnectionServer => ({
  kind: "http",
  resource: "https://api.acme.com/v1",
  definition: {
    baseUrl: "https://api.acme.com/v1",
    operations: [listInvoices, createRefund],
    requestTool: false,
    readOnly: false,
    ...overrides,
  },
});

const unreachableTransport = {
  resolveHost: () => {
    throw new Error("listing must not resolve hosts");
  },
  fetchImpl: (() => {
    throw new Error("listing must not send requests");
  }) as unknown as typeof fetch,
};

describe("ManagedConnectionGuards for an HTTP server", () => {
  concurrentTest("allows only the base URL's origin", () => {
    const guard = new ManagedConnectionGuards().for(httpServer());

    expect(guard.isAllowedUrl("https://api.acme.com/v1/invoices")).toBe(true);
    expect(guard.isAllowedUrl("https://api.acme.com/other")).toBe(true);
    expect(guard.isAllowedUrl("https://auth.acme.com/token")).toBe(false);
    expect(guard.isAllowedUrl("http://api.acme.com/v1/invoices")).toBe(false);
  });

  concurrentTest("caches one guard per base URL", () => {
    const guards = new ManagedConnectionGuards();

    expect(guards.for(httpServer())).toBe(guards.for(httpServer()));
    expect(
      guards.for({ ...httpServer(), resource: "https://api.other.com" }),
    ).not.toBe(guards.for(httpServer()));
  });
});

describe("GuardedHttpMcpAdapter.listTools", () => {
  const adapter = new GuardedHttpMcpAdapter({
    guards: new ManagedConnectionGuards({ transport: unreachableTransport }),
  });

  concurrentTest("lists one tool per operation with its hints", () => {
    const tools = adapter.listTools(httpServer({ requestTool: true }));

    expect(tools.map((tool) => [tool.name, tool.readOnlyHint])).toEqual([
      ["list_invoices", true],
      ["create_refund", false],
      ["http_request", false],
    ]);
    expect(tools[1]?.inputSchema).toMatchObject({
      type: "object",
      required: ["invoiceId"],
    });
  });

  concurrentTest("a read-only connection hides its write operations", () => {
    const tools = adapter.listTools(httpServer({ readOnly: true }));

    expect(tools.map((tool) => tool.name)).toEqual(["list_invoices"]);
  });
});
