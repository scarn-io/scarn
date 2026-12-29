/**
 * JSON value and JSON Schema types shared across the package, plus a small
 * helper for JSON pointers. `JsonValue` is the generated type of the pipeline
 * document's `JsonValue` component. `isJsonObject` and `jsonPointer` are
 * copies of `@scarn/shared-core/pipelines`' (the SDK imports no workspace
 * package); `packages/shared-core/tests/pipelines/sdk-copies.test.ts` runs
 * both on the same cases.
 */
import type { JsonValue } from "./generated/types.gen";

export type { JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export type JsonSchemaObject = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: JsonSchema;
  items?: JsonSchema;
  prefixItems?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  enum?: JsonValue[];
  const?: JsonValue;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  definitions?: Record<string, JsonSchema>;
  title?: string;
  description?: string;
  format?: string;
  [key: string]: unknown;
};

export type JsonSchema = boolean | JsonSchemaObject;

export function isJsonObject(
  value: JsonValue | undefined,
): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapePointerSegment(segment: string | number): string {
  return String(segment).replaceAll("~", "~0").replaceAll("/", "~1");
}

/** Builds an RFC 6901 JSON pointer such as `/nodes/fix/next/routes/1/args/plan`. */
export function jsonPointer(segments: readonly (string | number)[]): string {
  return segments
    .map((segment) => `/${escapePointerSegment(segment)}`)
    .join("");
}
