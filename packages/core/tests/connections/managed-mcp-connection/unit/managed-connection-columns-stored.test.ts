import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { readStoredManagedConnectionColumns } from "@/connections/managed-mcp-connection/contracts/managed-connection-columns-stored";
import { isHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { managedConnectionFromRow } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import type { managedMcpConnections } from "@/lib/db/schema";
import { noopLogger } from "@scarn/observability/logging";
import { concurrentTest } from "tests/utils";
import v2DatadogKey from "../fixtures/key-fields/v2-datadog-key.json";
import v2OAuth from "../fixtures/key-fields/v2-oauth.json";
import v4HttpKey from "../fixtures/http-definition/v4-http-key.json";
import v4McpOAuth from "../fixtures/http-definition/v4-mcp-oauth.json";
import v3CustomKey from "../fixtures/key-headers/v3-custom-key.json";
import v3DatadogKey from "../fixtures/key-headers/v3-datadog-key.json";
import v1DatadogSite from "../fixtures/option-choices/v1-datadog-site.json";
import v1None from "../fixtures/option-choices/v1-none.json";
import v1UnlistedChoice from "../fixtures/option-choices/v1-unlisted-choice.json";

const NOW = new Date("2026-12-15T12:00:00.000Z");

type Fixture = {
  schemaVersion: number;
  method?: string;
  optionChoices: unknown;
  keyFields?: unknown;
  keyHeaders?: unknown;
  httpDefinition?: unknown;
  kind?: "mcp" | "http";
  resource?: string;
  preset?: string | null;
  expected: object;
};

/** v1 fixtures predate key fields: they read as an OAuth connection with no fields. */
const v1 = (fixture: Fixture): Fixture => ({
  ...fixture,
  expected: {
    optionChoices: fixture.expected,
    keyFields: null,
    keyHeaders: null,
    httpDefinition: null,
  },
});

/** v2 fixtures predate key headers: they read with none. */
const v2 = (fixture: Fixture): Fixture => ({
  ...fixture,
  expected: { ...fixture.expected, keyHeaders: null, httpDefinition: null },
});

/** v3 fixtures predate HTTP connections: they read as MCP rows with no definition. */
const v3 = (fixture: Fixture): Fixture => ({
  ...fixture,
  expected: { ...fixture.expected, httpDefinition: null },
});

const fixtures: [string, Fixture][] = [
  ["v1 with no choices (every row written before options)", v1(v1None)],
  ["v1 with a Datadog site", v1(v1DatadogSite)],
  ["v1 with a choice the connector no longer lists", v1(v1UnlistedChoice)],
  ["v2 OAuth connection", v2(v2OAuth)],
  ["v2 Datadog key connection", v2(v2DatadogKey)],
  ["v3 Datadog key connection", v3(v3DatadogKey)],
  ["v3 custom key connection", v3({ ...v3CustomKey, preset: null })],
  ["v4 MCP OAuth connection", v4McpOAuth],
  ["v4 HTTP key connection", { ...(v4HttpKey as Fixture), preset: null }],
];

type ManagedConnectionRow = typeof managedMcpConnections.$inferSelect;

const row = (
  schemaVersion: number,
  columns: {
    optionChoices: unknown;
    keyFields?: unknown;
    keyHeaders?: unknown;
    httpDefinition?: unknown;
    kind?: "mcp" | "http" | undefined;
    resource?: string | undefined;
    method?: string | undefined;
    preset?: string | null | undefined;
  },
): ManagedConnectionRow => {
  const isKey = columns.keyFields !== undefined && columns.keyFields !== null;
  const isHttp = columns.kind === "http";
  return {
    id: createUuidV7(),
    projectId: createUuidV7(),
    name: "datadog",
    label: "Datadog",
    kind: columns.kind ?? "mcp",
    resource: columns.resource ?? "https://mcp.us5.datadoghq.com/v1/mcp",
    issuerOrigin: isHttp ? null : "https://mcp.us5.datadoghq.com",
    clientRegistration: isHttp ? null : "dcr",
    httpDefinition: columns.httpDefinition ?? null,
    suppliedClientId: null,
    suppliedRedirectUri: null,
    discovery: {},
    scopes: null,
    preset: columns.preset === undefined ? "datadog" : columns.preset,
    projectConnectorId: null,
    method: columns.method ?? "oauth",
    optionChoices: columns.optionChoices,
    keyFields: columns.keyFields ?? null,
    keyHeaders: columns.keyHeaders ?? null,
    schemaVersion,
    state: isKey ? "ready" : "disconnected",
    reasonCode: null,
    generation: isKey ? 1 : 0,
    version: 0,
    activeGrantId: null,
    candidateGrantId: null,
    connectedByUserId: isKey ? createUuidV7() : null,
    createdAt: NOW,
    updatedAt: NOW,
  };
};

describe("managed connection versioned columns stored read", () => {
  for (const [name, fixture] of fixtures) {
    concurrentTest(`reads the ${name} fixture`, () => {
      const read = readStoredManagedConnectionColumns(
        fixture.schemaVersion,
        fixture,
      );
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(fixture.expected);
    });

    concurrentTest(`maps the ${name} fixture through the row mapper`, () => {
      const connection = managedConnectionFromRow(
        row(fixture.schemaVersion, fixture),
        noopLogger,
      );
      expect<object>({
        optionChoices: connection.optionChoices,
        keyFields: connection.keyFields,
        keyHeaders: connection.keyHeaders,
        httpDefinition: isHttpConnectionServer(connection.server)
          ? connection.server.definition
          : null,
      }).toEqual(fixture.expected);
      expect(connection.method).toBe(fixture.method ?? "oauth");
      expect(connection.server.kind ?? "mcp").toBe(fixture.kind ?? "mcp");
    });
  }

  for (const preset of ["github-mcp", "github"]) {
    concurrentTest(
      `maps a confidential ${preset} row to GitHub's client key`,
      () => {
        const connection = managedConnectionFromRow(
          {
            ...row(4, { optionChoices: {}, preset }),
            resource: "https://api.githubcopilot.com/mcp",
            issuerOrigin: "https://github.com",
            clientRegistration: "confidential",
          },
          noopLogger,
        );
        expect(connection.server).toMatchObject({
          clientRegistration: "confidential",
          confidentialConnector: "github",
        });
      },
    );
  }

  concurrentTest(
    "maps a confidential row's client key to its preset when it has no override",
    () => {
      const connection = managedConnectionFromRow(
        {
          ...row(4, { optionChoices: {}, preset: "gitlab" }),
          resource: "https://gitlab.com/api/v4/mcp",
          issuerOrigin: "https://gitlab.com",
          clientRegistration: "confidential",
        },
        noopLogger,
      );
      expect(connection.server).toMatchObject({
        confidentialConnector: "gitlab",
      });
    },
  );

  concurrentTest("maps the v4 HTTP fixture to an HTTP server", () => {
    const connection = managedConnectionFromRow(
      row(4, { ...(v4HttpKey as Fixture), preset: null }),
      noopLogger,
    );
    expect<object>(connection.server).toEqual({
      kind: "http",
      resource: v4HttpKey.resource,
      definition: v4HttpKey.expected.httpDefinition,
    });
  });

  concurrentTest(
    "reads a v4 definition's optional query-string key templates",
    () => {
      const read = readStoredManagedConnectionColumns(4, {
        optionChoices: {},
        keyFields: { token: { project: "ACME_API_TOKEN" } },
        keyHeaders: {},
        httpDefinition: {
          ...v4HttpKey.httpDefinition,
          authQuery: { api_key: "{token}" },
        },
      });
      if (!read.success) throw new Error(read.reason);
      expect(read.value.httpDefinition?.authQuery).toEqual({
        api_key: "{token}",
      });
      expect(read.value.keyHeaders).toEqual({});
    },
  );

  concurrentTest("reads a v3 row's http_definition as null even if set", () => {
    const read = readStoredManagedConnectionColumns(3, {
      optionChoices: {},
      httpDefinition: v4HttpKey.httpDefinition,
    });
    expect(read).toEqual({
      success: true,
      value: {
        optionChoices: {},
        keyFields: null,
        keyHeaders: null,
        httpDefinition: null,
      },
    });
  });

  concurrentTest(
    "reads a v4 definition the write rules refuse (no operations, bad names, unknown keys)",
    () => {
      const read = readStoredManagedConnectionColumns(4, {
        optionChoices: {},
        keyFields: { token: { project: "X" } },
        httpDefinition: {
          baseUrl: "http://localhost:8080",
          operations: [
            {
              name: "Not Snake",
              description: "",
              method: "GET",
              path: "no-leading-slash",
              params: { header: { Authorization: { type: "string" } } },
              futureField: true,
            },
          ],
          requestTool: true,
          readOnly: false,
        },
      });
      if (!read.success) throw new Error(read.reason);
      expect(read.value.httpDefinition?.operations[0]).toEqual({
        name: "Not Snake",
        description: "",
        method: "GET",
        path: "no-leading-slash",
        params: { header: { Authorization: { type: "string" } } },
      });
    },
  );

  for (const [name, httpDefinition] of [
    ["an array", []],
    ["no base URL", { operations: [], requestTool: false, readOnly: true }],
    [
      "an unknown method",
      {
        baseUrl: "https://api.acme.example",
        operations: [
          { name: "x", description: "", method: "TRACE", path: "/x" },
        ],
        requestTool: false,
        readOnly: true,
      },
    ],
  ] as const) {
    concurrentTest(`reports ${name} http definition as unreadable`, () => {
      const read = readStoredManagedConnectionColumns(4, {
        optionChoices: {},
        httpDefinition,
      });
      expect(read.success).toBe(false);
    });
  }

  concurrentTest(
    "an http row without a definition throws instead of reading as MCP",
    () => {
      expect(() =>
        managedConnectionFromRow(
          row(4, { optionChoices: {}, kind: "http" }),
          noopLogger,
        ),
      ).toThrow(/HTTP connection but has no definition/);
    },
  );

  concurrentTest("reads a v1 row's key_fields as null even if set", () => {
    const read = readStoredManagedConnectionColumns(1, {
      optionChoices: {},
      keyFields: { token: { project: "X" } },
    });
    expect(read).toEqual({
      success: true,
      value: {
        optionChoices: {},
        keyFields: null,
        keyHeaders: null,
        httpDefinition: null,
      },
    });
  });

  concurrentTest("reads a v2 row's key_headers as null even if set", () => {
    const read = readStoredManagedConnectionColumns(2, {
      optionChoices: {},
      keyFields: { token: { project: "X" } },
      keyHeaders: { Authorization: "{token}" },
    });
    expect(read).toEqual({
      success: true,
      value: {
        optionChoices: {},
        keyFields: { token: { project: "X" } },
        keyHeaders: null,
        httpDefinition: null,
      },
    });
  });

  concurrentTest("reports an unknown schema_version as unreadable", () => {
    const read = readStoredManagedConnectionColumns(5, {
      optionChoices: {},
    });
    expect(read).toEqual({
      success: false,
      reason: "unknown schema_version 5 (current is 4)",
    });
  });

  for (const [name, optionChoices] of [
    ["null", null],
    ["an array", []],
    ["a string", "us5.datadoghq.com"],
    ["a non-string choice", { site: 5 }],
  ] as const) {
    concurrentTest(`reports ${name} choices as unreadable`, () => {
      const read = readStoredManagedConnectionColumns(1, { optionChoices });
      expect(read.success).toBe(false);
    });
  }

  for (const [name, keyFields] of [
    ["an array", []],
    ["a bare value", { token: "secret-value" }],
    ["a reference with no project", { token: { user: 5 } }],
  ] as const) {
    concurrentTest(`reports ${name} key fields as unreadable`, () => {
      const read = readStoredManagedConnectionColumns(2, {
        optionChoices: {},
        keyFields,
      });
      expect(read.success).toBe(false);
    });
  }

  for (const [name, keyHeaders] of [
    ["an array", []],
    ["a non-string template", { Authorization: 5 }],
  ] as const) {
    concurrentTest(`reports ${name} key headers as unreadable`, () => {
      const read = readStoredManagedConnectionColumns(3, {
        optionChoices: {},
        keyFields: { token: { project: "X" } },
        keyHeaders,
      });
      expect(read.success).toBe(false);
    });
  }

  concurrentTest(
    "a single read of an unreadable row throws MANAGED_MCP_CONNECTIONS_ROW_UNREADABLE",
    () => {
      expect(() =>
        managedConnectionFromRow(
          row(1, { optionChoices: { site: 5 } }),
          noopLogger,
        ),
      ).toThrow(
        expect.objectContaining({
          code: "MANAGED_MCP_CONNECTIONS_ROW_UNREADABLE",
        }),
      );
    },
  );
});
