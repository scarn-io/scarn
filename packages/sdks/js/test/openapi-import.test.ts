import { describe, expect, test } from "bun:test";
import { methodPathName, snakeCaseName } from "../src/connectors/openapi-names";
import { importSpec, op, run, spec } from "./openapi-import-support";

/**
 * `importOpenApi` (ADR 0040, decisions 20 to 24): names, descriptions,
 * `$ref`s, servers and filters.
 */

describe("names", () => {
  test("snake_cases operation IDs of every style", () => {
    expect(snakeCaseName("listInvoices")).toBe("list_invoices");
    expect(snakeCaseName("list-invoices")).toBe("list_invoices");
    expect(snakeCaseName("invoices.list")).toBe("invoices_list");
    expect(snakeCaseName("getHTTPStatus")).toBe("get_http_status");
    expect(snakeCaseName("2fa.enable")).toBe("op_2fa_enable");
  });

  test("falls back to the method and path", () => {
    expect(methodPathName("GET", "/invoices/{invoiceId}")).toBe(
      "get_invoices_by_invoice_id",
    );
  });

  test("dedupes collisions and truncates to 64 characters", () => {
    const long = "a".repeat(80);
    const result = run(
      spec({
        paths: {
          "/a": { get: op({ operationId: "listThings" }) },
          "/b": { get: op({ operationId: "list_things" }) },
          "/c": {
            get: op({ operationId: long }),
            post: op({ operationId: long }),
          },
          "/invoices/{invoiceId}": {
            get: op({
              parameters: [
                {
                  name: "invoiceId",
                  in: "path",
                  required: true,
                  schema: { type: "string" },
                },
              ],
            }),
          },
        },
      }),
    );
    expect(result.operations.map((operation) => operation.name)).toEqual([
      "list_things",
      "list_things_2",
      "a".repeat(64),
      `${"a".repeat(62)}_2`,
      "get_invoices_by_invoice_id",
    ]);
  });

  test("renames path parameters the operation format can't use, in the template too", () => {
    const result = run(
      spec({
        paths: {
          "/users/{user id}/items/{1st}": {
            get: op({
              operationId: "getItem",
              parameters: [
                {
                  name: "user id",
                  in: "path",
                  required: true,
                  schema: { type: "string" },
                },
                {
                  name: "1st",
                  in: "path",
                  required: true,
                  schema: { type: "integer" },
                },
              ],
            }),
          },
        },
      }),
    );
    expect(result.operations[0]?.path).toBe("/users/{user_id}/items/{_1st}");
    expect(result.operations[0]?.params?.path).toEqual({
      user_id: { type: "string" },
      _1st: { type: "integer" },
    });
  });
});

describe("descriptions", () => {
  test("joins summary and description, cut to 1000 characters", () => {
    const result = run(
      spec({
        paths: {
          "/a": {
            get: op({
              operationId: "a",
              summary: "List all things",
              description: "x".repeat(2000),
            }),
          },
        },
      }),
    );
    const description = result.operations[0]?.description ?? "";
    expect(description.startsWith("List all things\n\nxxx")).toBe(true);
    expect(description.length).toBe(1000);
    expect(result.warnings).toEqual([]);
  });

  test("warns about missing or short ones and falls back to the method and path", () => {
    const result = run(
      spec({
        paths: {
          "/a": {
            get: op({ operationId: "a", summary: undefined }),
            post: op({ operationId: "b", summary: "Make" }),
          },
        },
      }),
    );
    expect(result.operations.map((operation) => operation.description)).toEqual(
      ["GET /a", "Make (POST /a)"],
    );
    expect(result.warnings).toHaveLength(2);
  });
});

describe("$refs", () => {
  test("resolves parameters, request bodies and schemas, cutting cycles", () => {
    const result = run(
      spec({
        paths: {
          "/nodes/{id}": {
            parameters: [{ $ref: "#/components/parameters/Id" }],
            put: op({
              operationId: "putNode",
              requestBody: { $ref: "#/components/requestBodies/Node" },
            }),
          },
          "/remote": {
            get: op({
              operationId: "remote",
              parameters: [
                {
                  name: "q",
                  in: "query",
                  schema: { $ref: "https://example.com/q.json" },
                },
              ],
            }),
          },
        },
        components: {
          parameters: {
            Id: {
              name: "id",
              in: "path",
              required: true,
              schema: { $ref: "#/components/schemas/Id" },
            },
          },
          requestBodies: {
            Node: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Node" },
                },
              },
            },
          },
          schemas: {
            Id: { type: "string", nullable: true },
            Node: {
              type: "object",
              properties: {
                name: { type: "string" },
                children: {
                  type: "array",
                  items: { $ref: "#/components/schemas/Node" },
                },
              },
            },
          },
        },
      }),
    );
    const [putNode, remote] = result.operations;
    expect(putNode?.params?.path).toEqual({ id: { type: ["string", "null"] } });
    expect(putNode?.body).toEqual({
      contentType: "application/json",
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          children: { type: "array", items: {} },
        },
      },
    });
    expect(remote?.params?.query).toEqual({ q: {} });
    expect(result.dropped.map((item) => item.kind).sort()).toEqual([
      "cyclic_ref",
      "remote_ref",
    ]);
  });
});

describe("servers", () => {
  const servers = [
    { url: "http://localhost:8080" },
    {
      url: "https://{region}.acme.example/v1",
      variables: { region: { default: "eu" } },
    },
    { url: "https://api.acme.example/v2" },
  ];
  const doc = spec({
    servers,
    paths: { "/a": { get: op({ operationId: "a" }) } },
  });

  test("defaults to the first public https server, variables filled, others dropped", () => {
    const result = run(doc);
    expect(result.baseUrl).toBe("https://eu.acme.example/v1");
    expect(result.servers).toHaveLength(3);
    expect(
      result.dropped.filter((item) => item.kind === "server"),
    ).toHaveLength(2);
  });

  test("takes an index or a URL", () => {
    expect(run(doc, { server: 2 }).baseUrl).toBe("https://api.acme.example/v2");
    expect(run(doc, { server: "https://other.acme.example/" }).baseUrl).toBe(
      "https://other.acme.example",
    );
  });

  test("resolves a relative server against the spec's URL", () => {
    const relative = spec({
      servers: [{ url: "/api" }],
      paths: { "/a": { get: op({ operationId: "a" }) } },
    });
    expect(
      run(relative, { specUrl: "https://acme.example/openapi.json" }).baseUrl,
    ).toBe("https://acme.example/api");
    expect(importSpec(relative)).toMatchObject({
      ok: false,
      code: "no_server",
    });
  });
});

describe("filters", () => {
  const many = spec({
    paths: Object.fromEntries(
      Array.from({ length: 45 }, (_, index) => [
        `/things${String(index)}`,
        {
          get: op({
            operationId: `getThing${String(index)}`,
            tags: index < 5 ? ["small"] : ["big"],
          }),
        },
      ]),
    ),
  });

  test("refuses more than 40 operations without a filter, listing tags", () => {
    expect(importSpec(many)).toMatchObject({
      ok: false,
      code: "needs_filter",
      operationCount: 45,
      tags: [
        { name: "small", count: 5 },
        { name: "big", count: 40 },
      ],
    });
  });

  test("filters by tag and by operation ID or tool name", () => {
    expect(run(many, { tags: ["small"] }).operations).toHaveLength(5);
    expect(
      run(many, { operationIds: ["getThing7", "get_thing9"] }).operations.map(
        (operation) => operation.name,
      ),
    ).toEqual(["get_thing7", "get_thing9"]);
    expect(importSpec(many, { tags: ["nope"] })).toMatchObject({
      ok: false,
      code: "no_operations",
    });
  });

  test("refuses more than 100 after filtering", () => {
    const huge = spec({
      paths: Object.fromEntries(
        Array.from({ length: 101 }, (_, index) => [
          `/t${String(index)}`,
          { get: op({ operationId: `t${String(index)}` }) },
        ]),
      ),
    });
    expect(importSpec(huge, { tags: ["(untagged)"] })).toMatchObject({
      ok: false,
      code: "too_many_operations",
    });
  });
});
