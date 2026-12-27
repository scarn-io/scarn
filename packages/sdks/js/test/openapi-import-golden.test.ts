import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  httpOperationsProblems,
  importOpenApi,
  type OpenApiImportOptions,
} from "../src/connectors";
import type { JsonValue } from "../src/contracts/pipeline-document/json";

/**
 * Golden imports of real public specs (ADR 0040, phase 3): the OAI petstore
 * (small, http-only server), the Swagger petstore 3 (`$ref`s, tags, mixed
 * bodies, OAuth 2 and API key) and PokéAPI (102 operations, responses
 * trimmed, must be filtered). Run with `UPDATE_GOLDEN=1` to rewrite the
 * expected files after an intended change.
 */

const FIXTURES = path.join(import.meta.dir, "fixtures", "openapi");

const CASES: {
  readonly name: string;
  readonly spec: string;
  readonly options: OpenApiImportOptions;
}[] = [
  {
    name: "petstore",
    spec: "petstore.json",
    options: { server: "https://petstore.swagger.io/v1" },
  },
  {
    name: "petstore3",
    spec: "petstore3.json",
    options: { specUrl: "https://petstore3.swagger.io/api/v3/openapi.json" },
  },
  { name: "pokeapi-unfiltered", spec: "pokeapi.json", options: {} },
  {
    name: "pokeapi-berries-items",
    spec: "pokeapi.json",
    options: { tags: ["berries", "items"], operationIds: ["meta_retrieve"] },
  },
];

const readJson = (file: string): JsonValue =>
  JSON.parse(readFileSync(path.join(FIXTURES, file), "utf8")) as JsonValue;

describe("importOpenApi golden imports", () => {
  for (const { name, spec, options } of CASES) {
    test(name, () => {
      const result = importOpenApi(readJson(spec), options);
      const goldenFile = `${name}.expected.json`;
      if (process.env["UPDATE_GOLDEN"] === "1") {
        writeFileSync(
          path.join(FIXTURES, goldenFile),
          `${JSON.stringify(result, null, 2)}\n`,
        );
      }

      expect(JSON.parse(JSON.stringify(result))).toEqual(
        readJson(goldenFile) as never,
      );
      if (result.ok) {
        expect(httpOperationsProblems(result.operations)).toEqual([]);
      }
    });
  }
});
