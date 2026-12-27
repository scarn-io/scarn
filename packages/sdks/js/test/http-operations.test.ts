import { describe, expect, test } from "bun:test";
import {
  HTTP_OPERATIONS_WARNING_THRESHOLD,
  type HttpOperation,
  httpOperationProblems,
  httpOperationsProblems,
  httpOperationsSchema,
  httpOperationsWarnings,
  httpOperationTool,
  MAX_HTTP_OPERATIONS,
} from "../src/connectors";

const createRefund: HttpOperation = {
  name: "create_refund",
  description: "Refunds part or all of an invoice's payment.",
  method: "POST",
  path: "/invoices/{invoiceId}/refunds",
  params: {
    path: { invoiceId: { type: "string" } },
    query: { expand: { type: "string" }, dry_run: { type: "boolean" } },
    header: { "Idempotency-Key": { type: "string" } },
    required: ["Idempotency-Key"],
  },
  body: {
    contentType: "application/json",
    schema: {
      type: "object",
      properties: { amount: { type: "integer" } },
      required: ["amount"],
    },
  },
};

function hasOneProblem(
  expected: string | RegExp,
): (problems: readonly string[]) => boolean {
  return (problems) =>
    problems.length === 1 &&
    (typeof expected === "string"
      ? (problems[0] ?? "").includes(expected)
      : expected.test(problems[0] ?? ""));
}

function operation(overrides: Partial<HttpOperation>): HttpOperation {
  return {
    name: "list_invoices",
    description: "Lists invoices, newest first.",
    method: "GET",
    path: "/invoices",
    ...overrides,
  };
}

describe("httpOperationTool", () => {
  test("builds one flat input schema from path, query, header and body", () => {
    expect(httpOperationTool(createRefund)).toEqual({
      name: "create_refund",
      description: "Refunds part or all of an invoice's payment.",
      inputSchema: {
        type: "object",
        properties: {
          invoiceId: { type: "string" },
          expand: { type: "string" },
          dry_run: { type: "boolean" },
          "Idempotency-Key": { type: "string" },
          body: {
            type: "object",
            properties: { amount: { type: "integer" } },
            required: ["amount"],
          },
        },
        required: ["invoiceId", "Idempotency-Key", "body"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    });
  });

  test("an optional body and no parameters leave nothing required", () => {
    const tool = httpOperationTool(
      operation({
        method: "POST",
        path: "/ping",
        body: {
          contentType: "application/json",
          schema: { type: "object" },
          required: false,
        },
      }),
    );
    expect(tool.inputSchema).toEqual({
      type: "object",
      properties: { body: { type: "object" } },
      additionalProperties: false,
    });
  });

  test("an empty description falls back to the method and path", () => {
    expect(
      httpOperationTool(operation({ description: "  " })).description,
    ).toBe("GET /invoices");
  });

  test("doesn't share schema objects with the operation", () => {
    const tool = httpOperationTool(createRefund);
    expect(tool.inputSchema.properties?.invoiceId).not.toBe(
      createRefund.params?.path?.invoiceId,
    );
  });

  describe("annotations", () => {
    const hints = (overrides: Partial<HttpOperation>) =>
      httpOperationTool(operation(overrides)).annotations;

    test("GET is read-only and not destructive", () => {
      expect(hints({ method: "GET" })).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      });
    });

    test("DELETE is destructive", () => {
      expect(hints({ method: "DELETE" })).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: true,
      });
    });

    test("PUT and PATCH write without being destructive", () => {
      for (const method of ["PUT", "PATCH", "POST"] as const) {
        expect(hints({ method })).toEqual({
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        });
      }
    });

    test("explicit flags win over the defaults", () => {
      expect(hints({ method: "POST", readOnly: true })).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
      expect(hints({ method: "GET", readOnly: false })).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
      expect(hints({ method: "DELETE", destructive: false })).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
      expect(hints({ method: "PUT", destructive: true })).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      });
    });
  });
});

describe("httpOperationProblems", () => {
  test("a valid operation has none", () => {
    expect(httpOperationProblems(createRefund)).toEqual([]);
    expect(httpOperationProblems(operation({}))).toEqual([]);
  });

  test("names must be snake_case", () => {
    for (const name of ["listInvoices", "list-invoices", "_x", "1x", ""]) {
      expect(httpOperationProblems(operation({ name }))).toSatisfy(
        hasOneProblem("must be snake_case"),
      );
    }
    expect(httpOperationProblems(operation({ name: "list_v2_items" }))).toEqual(
      [],
    );
  });

  describe("names that clash across locations", () => {
    test("query and header", () => {
      expect(
        httpOperationProblems(
          operation({
            params: {
              query: { version: { type: "string" } },
              header: { version: { type: "string" } },
            },
          }),
        ),
      ).toEqual(["params.header.version: clashes with params.query.version"]);
    });

    test("path and query", () => {
      expect(
        httpOperationProblems(
          operation({
            path: "/invoices/{id}",
            params: {
              path: { id: { type: "string" } },
              query: { id: { type: "string" } },
            },
          }),
        ),
      ).toEqual(["params.query.id: clashes with params.path.id"]);
    });

    test("a parameter called body when the operation takes a body", () => {
      expect(
        httpOperationProblems(
          operation({
            method: "POST",
            params: { query: { body: { type: "string" } } },
            body: { contentType: "application/json", schema: {} },
          }),
        ),
      ).toEqual([
        `params.query.body: clashes with the request body's "body" input`,
      ]);
    });

    test("a parameter called body is fine without a body", () => {
      expect(
        httpOperationProblems(
          operation({ params: { query: { body: { type: "string" } } } }),
        ),
      ).toEqual([]);
    });
  });

  describe("header parameters", () => {
    test.each([
      ["Authorization"],
      ["authorization"],
      ["Proxy-Authorization"],
      ["Cookie"],
      ["X-API-Key"],
      ["X-Auth-Token"],
      ["Host"],
      ["Content-Type"],
    ])("refuse %p", (header) => {
      expect(
        httpOperationProblems(
          operation({ params: { header: { [header]: { type: "string" } } } }),
        ),
      ).toEqual([
        `params.header.${header}: credentials and transport headers come from the connection, not the operation`,
      ]);
    });

    test("refuse headers the sign-in method sets", () => {
      expect(
        httpOperationProblems(
          operation({ params: { header: { "DD-Site": { type: "string" } } } }),
          { reservedHeaders: ["dd-site"] },
        ),
      ).toEqual(["params.header.DD-Site: the sign-in method sets this header"]);
    });

    test("refuse query keys the sign-in method fills", () => {
      expect(
        httpOperationProblems(
          operation({ params: { query: { app_id: { type: "string" } } } }),
          { reservedQuery: ["app_id"] },
        ),
      ).toEqual([
        "params.query.app_id: the sign-in method fills this query key",
      ]);
    });
  });

  test("params.required names only query or header parameters", () => {
    expect(
      httpOperationProblems(
        operation({
          path: "/a/{id}",
          params: {
            path: { id: { type: "string" } },
            required: ["id", "missing"],
          },
        }),
      ),
    ).toEqual([
      'params.required: "id" is a path parameter, which is always required',
      'params.required: "missing" is not a parameter',
    ]);
  });

  test("a GET can't take a body", () => {
    expect(
      httpOperationProblems(
        operation({ body: { contentType: "application/json", schema: {} } }),
      ),
    ).toEqual(["body: a GET operation can't take a body"]);
  });

  test("readOnly and destructive together are refused", () => {
    expect(
      httpOperationProblems(
        operation({ method: "DELETE", readOnly: true, destructive: true }),
      ),
    ).toEqual(["an operation can't be both readOnly and destructive"]);
  });
});

describe("httpOperationsProblems", () => {
  test("refuses repeated names", () => {
    expect(
      httpOperationsProblems([operation({}), operation({ method: "POST" })]),
    ).toEqual([
      'operations[1] (list_invoices): name "list_invoices" is repeated',
    ]);
  });

  test("prefixes each operation's problems", () => {
    expect(httpOperationsProblems([operation({ path: "/a/../b" })])).toSatisfy(
      hasOneProblem(/^operations\[0\] \(list_invoices\): path/u),
    );
  });

  test("needs at least one and at most the limit", () => {
    expect(httpOperationsProblems([])).toEqual([
      "operations must list at least one",
    ]);
    const many = Array.from({ length: MAX_HTTP_OPERATIONS + 1 }, (_, index) =>
      operation({ name: `op_${String(index)}` }),
    );
    expect(httpOperationsProblems(many)).toSatisfy(
      hasOneProblem(`at most ${String(MAX_HTTP_OPERATIONS)}`),
    );
    expect(httpOperationsProblems(many.slice(1))).toEqual([]);
  });

  test("the schema parses the stored shape and reports problems", () => {
    expect(httpOperationsSchema.parse([createRefund])).toEqual([createRefund]);
    expect(
      httpOperationsSchema.safeParse([{ ...createRefund, method: "TRACE" }])
        .success,
    ).toBe(false);
    expect(
      httpOperationsSchema.safeParse([{ ...createRefund, extra: true }])
        .success,
    ).toBe(false);
    const clash = httpOperationsSchema.safeParse([createRefund, createRefund]);
    expect(clash.success).toBe(false);
    expect(clash.error?.issues.map((issue) => issue.message)).toEqual([
      'operations[1] (create_refund): name "create_refund" is repeated',
    ]);
  });
});

describe("httpOperationsWarnings", () => {
  test("flags short descriptions and long lists", () => {
    const ops = Array.from(
      { length: HTTP_OPERATIONS_WARNING_THRESHOLD + 1 },
      (_, index) => operation({ name: `op_${String(index)}` }),
    );
    expect(httpOperationsWarnings(ops)).toSatisfy(
      hasOneProblem("consider splitting"),
    );
    expect(
      httpOperationsWarnings([operation({ description: "Lists." })]),
    ).toSatisfy(hasOneProblem("list_invoices: the description"));
    expect(httpOperationsWarnings([createRefund])).toEqual([]);
  });
});
