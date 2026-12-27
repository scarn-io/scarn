import { describe, expect, test } from "bun:test";
import {
  connectorConfigProblems,
  connectorServerUrls,
  defineConnector,
  machineOverrideFor,
  machineOverrideMethod,
  machineOverrideNames,
  resolveConnectorUrl,
} from "../src/connectors";
import { mcpHandleCatalog } from "../src/definitions/steps";
import {
  buildHttpOperationsLock,
  generateMcpToolCatalogSource,
  parseMcpToolLock,
  serializeMcpToolLock,
} from "../src/mcp-tools/codegen";
import {
  ACME_BILLING_OPERATIONS,
  acmeBilling,
} from "./fixtures/http-connector";

const LISTED_AT = "2026-12-01T00:00:00.000Z";

describe("a catalog http connector", () => {
  test("is valid and resolves its base URL per option", () => {
    const connector = defineConnector(acmeBilling());
    expect(connectorConfigProblems(acmeBilling())).toEqual([]);
    expect(connectorServerUrls(connector)).toEqual([
      "https://us.acme-billing.test/v1",
      "https://eu.acme-billing.test/v1",
    ]);
    expect(resolveConnectorUrl(connector, { region: "eu" })).toBe(
      "https://eu.acme-billing.test/v1",
    );
  });

  test("mounts as a remote handle on its default base URL with its connection", () => {
    const connector = defineConnector(acmeBilling());
    const handle = connector.mcp;
    if (handle.type !== "remote") throw new Error("expected a remote handle");
    expect(handle.name).toBe("acme-billing");
    expect(handle.server.url).toBe("https://us.acme-billing.test/v1");
    expect(handle.server.auth).toEqual({ connection: "acme-billing" });
    expect(mcpHandleCatalog(handle)?.source.server).toBe("acme-billing");
  });

  test.each([
    [
      "an invalid operation",
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "https://api.acme-billing.test",
          operations: [{ ...ACME_BILLING_OPERATIONS[0], name: "ListInvoices" }],
        },
      }),
      'server.operations[0] (ListInvoices): name "ListInvoices" must be snake_case',
    ],
    [
      "an operation declaring the method's key header",
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "https://api.acme-billing.test",
          operations: [
            {
              ...ACME_BILLING_OPERATIONS[0],
              params: { header: { "x-api-key": { type: "string" } } },
            },
          ],
        },
      }),
      "server.operations[0] (list_invoices): ",
    ],
    [
      "no operations",
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "https://api.acme-billing.test",
          operations: [],
        },
      }),
      "server.operations must list at least one",
    ],
    [
      "an http base URL",
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "http://api.acme-billing.test",
          operations: ACME_BILLING_OPERATIONS,
        },
      }),
      'server.baseUrl: baseUrl "http://api.acme-billing.test" must be a public https URL',
    ],
    [
      "a private base URL under one option",
      acmeBilling({
        options: {
          region: {
            label: "Region",
            default: "us",
            choices: { us: "US", "10.0.0.7": "Local" },
          },
        },
        server: {
          type: "http",
          baseUrl: "https://{region}/v1",
          operations: ACME_BILLING_OPERATIONS,
        },
      }),
      'baseUrl "https://10.0.0.7/v1"',
    ],
    [
      "a base URL template that isn't an option",
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "https://{zone}.acme-billing.test",
          operations: ACME_BILLING_OPERATIONS,
        },
      }),
      "server.baseUrl: {zone} is not an option",
    ],
    [
      "an oauth method",
      acmeBilling({
        methods: {
          ...acmeBilling().methods,
          oauth: { type: "oauth" },
        },
      }),
      "methods.oauth: an http server signs in with apiKey only for now",
    ],
    [
      "a none method",
      acmeBilling({ methods: { none: { type: "none" } } }),
      "methods.none: an http server signs in with apiKey only for now",
    ],
  ])("refuses %s", (_, config, expected) => {
    const problems = connectorConfigProblems(config);
    expect(problems.some((problem) => problem.includes(expected))).toBe(true);
    expect(() => defineConnector(config)).toThrow(expected);
  });

  test("an operation can't declare the method's header in another case", () => {
    const problems = connectorConfigProblems(
      acmeBilling({
        server: {
          type: "http",
          baseUrl: "https://api.acme-billing.test",
          operations: [
            {
              ...ACME_BILLING_OPERATIONS[0],
              params: { header: { "X-API-KEY": { type: "string" } } },
            },
          ],
        },
      }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("X-API-KEY");
  });

  test("has no machine override: only the relay serves its operations", () => {
    const connector = defineConnector(acmeBilling());
    const env = { ACME_BILLING_KEY: "synthetic-key" };
    expect(machineOverrideMethod(connector, env)).toBeUndefined();
    expect(machineOverrideFor(connector, env)).toBeUndefined();
    expect(machineOverrideNames([connector], env)).toEqual([]);
  });
});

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
