import { describe, expect, test } from "bun:test";
import type { HttpOperation } from "@scarn/sdk/connectors";
import {
  buildHttpOperationsLock,
  generateMcpToolCatalogSource,
  parseMcpToolLock,
  serializeMcpToolLock,
} from "../../src/mcp-codegen/index";

const LISTED_AT = "2026-12-01T00:00:00.000Z";

export const ACME_BILLING_OPERATIONS: readonly HttpOperation[] = [
  {
    name: "list_invoices",
    description: "Lists invoices, newest first.",
    method: "GET",
    path: "/invoices",
    params: { query: { limit: { type: "integer" } } },
  },
  {
    name: "create_refund",
    description: "Refunds part or all of an invoice's payment.",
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

describe("buildHttpOperationsLock", () => {
  const lock = (operations = ACME_BILLING_OPERATIONS, listedAt = LISTED_AT) =>
    buildHttpOperationsLock({ server: "acme-billing", listedAt, operations });

  test("records each operation's tool, sorted, and round-trips", () => {
    const built = lock();
    expect(built.tools.map((tool) => tool.name)).toEqual([
      "create_refund",
      "list_invoices",
    ]);
    expect(built.tools[1]).toEqual({
      name: "list_invoices",
      description: "Lists invoices, newest first.",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "integer" } },
        additionalProperties: false,
      },
    });
    expect(parseMcpToolLock(serializeMcpToolLock(built))).toEqual(built);
  });

  test("the hash changes when an operation does, not when listedAt does", () => {
    const base = lock().hash;
    expect(lock(ACME_BILLING_OPERATIONS, "2027-01-01T00:00:00.000Z").hash).toBe(
      base,
    );
    const [first, ...rest] = ACME_BILLING_OPERATIONS;
    if (first === undefined) throw new Error("fixture has operations");
    expect(
      lock([
        { ...first, description: "Lists invoices, oldest first." },
        ...rest,
      ]).hash,
    ).not.toBe(base);
    expect(
      lock([
        {
          ...first,
          params: { query: { limit: { type: "integer", maximum: 100 } } },
        },
        ...rest,
      ]).hash,
    ).not.toBe(base);
  });

  test("generates a typed catalog with one tool per operation", () => {
    const generated = generateMcpToolCatalogSource(lock());
    expect(generated.keys.map(({ name }) => name)).toEqual([
      "create_refund",
      "list_invoices",
    ]);
    expect(generated.warnings).toEqual([]);
  });
});
