/**
 * `jsonSchema(raw)`: a step `input` / `result` schema given as raw JSON
 * Schema. `defineStep`, `defineCodeStep` and MCP tool steps store it exactly as
 * written, where a zod schema is converted with `toJSONSchema`. The value
 * validates nothing at definition time; it exists so a stored schema can be
 * written back into source without the loss `z.fromJSONSchema` brings
 * (`$schema` added, `$defs` inlined).
 */
import { z } from "zod";
import { toJSONSchema, type $ZodType } from "zod/v4/core";

const rawSchemas = new WeakMap<object, Record<string, unknown>>();

/** A zod schema that `defineStep` and friends store as `raw`, unchanged. */
export function jsonSchema<T = unknown>(
  raw: Record<string, unknown>,
): z.ZodType<T> {
  const schema = z.custom<T>(() => true);
  rawSchemas.set(schema, structuredClone(raw));
  return schema;
}

/** The raw JSON Schema behind a `jsonSchema(...)` value, else `undefined`. */
export function rawJsonSchemaOf(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any authored schema
  schema: unknown,
): Record<string, unknown> | undefined {
  if (typeof schema !== "object" || schema === null) return undefined;
  const raw = rawSchemas.get(schema);
  return raw === undefined ? undefined : structuredClone(raw);
}

/**
 * `schema` as JSON Schema: a `jsonSchema(...)` value's raw schema, else zod's
 * conversion. `io: "input"` describes what the schema accepts (a field with
 * a default is not required) rather than what it produces.
 */
export function schemaToJson(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any authored schema
  schema: unknown,
  params: { readonly io?: "input" | "output" } = {},
): Record<string, unknown> {
  return (
    rawJsonSchemaOf(schema) ??
    toJSONSchema(
      schema as $ZodType,
      params.io === undefined ? undefined : { io: params.io },
    )
  );
}
