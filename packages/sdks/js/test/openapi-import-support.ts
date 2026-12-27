import { expect } from "bun:test";
import type { JsonValue } from "../src/contracts/pipeline-document/json";
import {
  httpOperationsProblems,
  importOpenApi,
  type OpenApiImport,
  type OpenApiImportOptions,
  type OpenApiImportResult,
} from "../src/connectors";

/** Spec builders shared by the `importOpenApi` tests. */

export const spec = (extra: Record<string, unknown> = {}) => ({
  openapi: "3.1.0",
  info: { title: "Acme", version: "1" },
  servers: [{ url: "https://api.acme.example/v1" }],
  paths: {},
  ...extra,
});

export const op = (extra: Record<string, unknown> = {}) => ({
  summary: "Does a useful thing for the caller",
  responses: { "200": { description: "OK" } },
  ...extra,
});

export const ok = (result: OpenApiImportResult): OpenApiImport => {
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  expect(httpOperationsProblems(result.operations)).toEqual([]);
  return result;
};

export const run = (document: object, options: OpenApiImportOptions = {}) =>
  ok(importOpenApi(document as JsonValue, options));

export const importSpec = (
  document: object,
  options: OpenApiImportOptions = {},
) => importOpenApi(document as JsonValue, options);
