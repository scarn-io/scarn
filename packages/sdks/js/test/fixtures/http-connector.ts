/**
 * A test-only catalog HTTP connector (plan decision 15), not in the
 * catalog: an `Http.api` backend on `https://{region}.acme-billing.test/v1`
 * with a key header and two operations.
 */
import type {
  DefineConnectorConfig,
  HttpApiBackend,
  HttpOperation,
} from "../../src/connectors";
import {
  mcpToolCatalog,
  type McpToolCatalog,
} from "../../src/definitions/steps";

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

export type AcmeBillingConfig = DefineConnectorConfig & {
  backend: HttpApiBackend;
  tools: McpToolCatalog;
};

export const acmeBilling = (
  overrides: Partial<Record<keyof AcmeBillingConfig, unknown>> = {},
): AcmeBillingConfig =>
  ({
    id: "acme-billing",
    label: "Acme Billing",
    description: "Acme's billing API.",
    options: {
      region: {
        label: "Region",
        default: "us",
        choices: { us: "US", eu: "EU" },
      },
    },
    backend: {
      type: "http-api",
      baseUrl: "https://{region}.acme-billing.test/v1",
      operations: ACME_BILLING_OPERATIONS,
    },
    auth: {
      key: {
        type: "apiKey",
        label: "API key",
        fields: { key: { label: "API key", env: "ACME_BILLING_KEY" } },
        headers: { "X-Api-Key": "{key}" },
      },
    },
    tools: mcpToolCatalog({ source: { server: "acme-billing" }, tools: {} }),
    ...overrides,
  }) as AcmeBillingConfig;
