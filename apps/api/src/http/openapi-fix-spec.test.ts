import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  findUnresolvedRefs,
  fixSpec,
  type OpenApiSpec,
} from "./openapi-fix-spec";

const specPath = path.resolve(
  import.meta.dir,
  "../../../../packages/sdks/openapi.json",
);

const jsonBody = (schema: OpenApiSpec) => ({
  requestBody: { content: { "application/json": { schema } } },
});

const jsonResponse = (schema: OpenApiSpec) => ({
  responses: { "200": { content: { "application/json": { schema } } } },
});

const conditionDef = {
  type: "object",
  properties: { all: { type: "array", items: { $ref: "#/$defs/Condition" } } },
};

describe("fixSpec", () => {
  test("drops /internal/ paths", () => {
    const spec = fixSpec({
      paths: { "/api/internal/x": { get: {} }, "/api/x": { get: {} } },
    });

    expect(Object.keys(spec["paths"] as object)).toEqual(["/api/x"]);
  });

  test("moves named definitions to components/schemas and points refs at them", () => {
    const spec = fixSpec({
      paths: {
        "/a": {
          post: jsonBody({
            type: "object",
            properties: { when: { $ref: "#/$defs/Condition" } },
            $defs: { Condition: conditionDef },
          }),
        },
        "/b": {
          post: jsonBody({
            type: "array",
            items: { $ref: "#/$defs/Condition" },
            $defs: { Condition: conditionDef },
          }),
        },
      },
    });

    expect(spec["components"]).toEqual({
      schemas: {
        Condition: {
          type: "object",
          properties: {
            all: {
              type: "array",
              items: { $ref: "#/components/schemas/Condition" },
            },
          },
        },
      },
    });
    expect(JSON.stringify(spec)).not.toContain("$defs");
    expect(findUnresolvedRefs(spec)).toEqual([]);
  });

  test("replaces anonymous recursive definitions with {} and inlines the rest", () => {
    const spec = fixSpec({
      paths: {
        "/a": {
          post: jsonBody({
            type: "object",
            properties: {
              json: { $ref: "#/$defs/__schema0" },
              shared: { $ref: "#/$defs/__schema1" },
            },
            $defs: {
              __schema0: {
                anyOf: [
                  { type: "string" },
                  { items: { $ref: "#/$defs/__schema0" } },
                ],
              },
              __schema1: { type: "string" },
            },
          }),
        },
      },
    });

    expect(spec["paths"]).toEqual({
      "/a": {
        post: jsonBody({
          type: "object",
          properties: { json: {}, shared: { type: "string" } },
        }),
      },
    });
  });

  test("names the output definition <id>Output when it differs from the input one", () => {
    const spec = fixSpec({
      paths: {
        "/a": {
          post: {
            ...jsonBody({
              $ref: "#/$defs/Rule",
              $defs: { Rule: { type: "object", required: [] } },
            }),
            ...jsonResponse({
              $ref: "#/$defs/Rule",
              $defs: { Rule: { type: "object", required: ["priority"] } },
            }),
          },
        },
      },
    });

    expect(spec["paths"]).toEqual({
      "/a": {
        post: {
          ...jsonBody({ $ref: "#/components/schemas/Rule" }),
          ...jsonResponse({ $ref: "#/components/schemas/RuleOutput" }),
        },
      },
    });
    expect(
      Object.keys((spec["components"] as { schemas: object }).schemas),
    ).toEqual(["Rule", "RuleOutput"]);
  });

  test("keeps one component when input and output definitions match", () => {
    const def = { type: "string" };
    const spec = fixSpec({
      paths: {
        "/a": {
          post: {
            ...jsonBody({
              type: "object",
              properties: { id: { $ref: "#/$defs/Id" } },
              $defs: { Id: def },
            }),
            ...jsonResponse({
              type: "object",
              properties: { id: { $ref: "#/$defs/Id" } },
              $defs: { Id: def },
            }),
          },
        },
      },
    });

    expect(spec["components"]).toEqual({ schemas: { Id: def } });
  });

  test("rejects one id with two different definitions", () => {
    expect(() =>
      fixSpec({
        paths: {
          "/a": {
            post: jsonBody({
              $ref: "#/$defs/X",
              $defs: { X: { type: "string" } },
            }),
          },
          "/b": {
            post: jsonBody({
              $ref: "#/$defs/X",
              $defs: { X: { type: "number" } },
            }),
          },
        },
      }),
    ).toThrow(/"X" has two different input definitions/);
  });

  test("rejects a ref to an id the spec never defines", () => {
    expect(() =>
      fixSpec({
        paths: { "/a": { post: jsonBody({ $ref: "#/$defs/Missing" }) } },
      }),
    ).toThrow(/"Missing"/);
  });
});

describe("packages/sdks/openapi.json", () => {
  const spec = JSON.parse(readFileSync(specPath, "utf8")) as OpenApiSpec;

  test("has no $defs", () => {
    expect(readFileSync(specPath, "utf8")).not.toContain('"$defs"');
  });

  test("points every $ref at an existing components/schemas entry", () => {
    expect(findUnresolvedRefs(spec)).toEqual([]);
  });
});
