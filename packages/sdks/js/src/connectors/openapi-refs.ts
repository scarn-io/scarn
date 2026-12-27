/**
 * `$ref` resolution for the OpenAPI importer: local refs (`#/...`) are
 * followed, remote refs and cycles are cut to `{}` and reported once each,
 * and schemas are turned from OpenAPI's dialect into plain JSON Schema.
 */
import type {
  JsonObject,
  JsonSchema,
  JsonSchemaObject,
  JsonValue,
} from "../contracts/pipeline-document/json";
import type { OpenApiDroppedItem } from "./openapi-types";

type Json = JsonObject;

const MAX_SCHEMA_DEPTH = 48;
const SCHEMA_MAP_KEYS = [
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
];
const SCHEMA_KEYS = [
  "items",
  "additionalProperties",
  "not",
  "contains",
  "if",
  "then",
  "else",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
];
const SCHEMA_LIST_KEYS = ["allOf", "anyOf", "oneOf", "prefixItems"];
const OPENAPI_ONLY_KEYS = new Set([
  "nullable",
  "discriminator",
  "xml",
  "externalDocs",
  "example",
]);

export const isJsonRecord = (value: JsonValue | undefined): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Follows `$ref`s in one OpenAPI document and records what it had to cut. */
export class OpenApiRefResolver {
  private readonly reported = new Set<string>();

  constructor(
    private readonly document: Json,
    private readonly dropped: OpenApiDroppedItem[],
  ) {}

  /**
   * The object a `$ref` chain ends at (siblings of `$ref` win), or undefined
   * when it is remote, missing or cyclic.
   */
  resolve(value: JsonValue | undefined): Json | undefined {
    const seen = new Set<string>();
    let current: JsonValue | undefined = value;
    let siblings: Json = {};
    while (isJsonRecord(current) && typeof current["$ref"] === "string") {
      const ref = current["$ref"];
      siblings = { ...withoutRef(current), ...siblings };
      if (seen.has(ref)) {
        this.report("cyclic_ref", ref, "the reference loops back to itself");
        return undefined;
      }
      seen.add(ref);
      current = this.lookup(ref);
    }
    return isJsonRecord(current) ? { ...current, ...siblings } : undefined;
  }

  /** A schema with every local `$ref` inlined, as plain JSON Schema. */
  schema(value: JsonValue | undefined): JsonSchema {
    return this.walkSchema(value, [], 0);
  }

  private walkSchema(
    value: JsonValue | undefined,
    stack: readonly string[],
    depth: number,
  ): JsonSchema {
    if (typeof value === "boolean") return value;
    if (!isJsonRecord(value)) return {};
    if (depth > MAX_SCHEMA_DEPTH) {
      this.report(
        "deep_schema",
        stack.at(-1) ?? "(inline schema)",
        `schemas nested deeper than ${String(MAX_SCHEMA_DEPTH)} levels were cut to {}`,
      );
      return {};
    }
    const ref = value["$ref"];
    if (typeof ref === "string") {
      if (stack.includes(ref)) {
        this.report(
          "cyclic_ref",
          ref,
          "a recursive schema was cut to {} where it refers to itself",
        );
        return descriptionOnly(value);
      }
      const target = this.lookup(ref);
      if (target === undefined) return descriptionOnly(value);
      const siblings = withoutRef(value);
      const resolved = this.walkSchema(target, [...stack, ref], depth + 1);
      if (typeof resolved === "boolean") return resolved;
      return { ...resolved, ...this.cleanKeys(siblings, stack, depth) };
    }
    return this.cleanKeys(value, stack, depth);
  }

  private cleanKeys(
    value: Json,
    stack: readonly string[],
    depth: number,
  ): JsonSchemaObject {
    const out: JsonSchemaObject = {};
    const walk = (child: JsonValue | undefined) =>
      this.walkSchema(child, stack, depth + 1);
    for (const [key, child] of Object.entries(value)) {
      if (OPENAPI_ONLY_KEYS.has(key) || key.startsWith("x-")) continue;
      if (SCHEMA_MAP_KEYS.includes(key) && isJsonRecord(child)) {
        out[key] = Object.fromEntries(
          Object.entries(child).map(([name, schema]) => [name, walk(schema)]),
        );
      } else if (SCHEMA_KEYS.includes(key) && typeof child !== "string") {
        out[key] = walk(child);
      } else if (SCHEMA_LIST_KEYS.includes(key) && Array.isArray(child)) {
        out[key] = child.map(walk);
      } else {
        out[key] = child;
      }
    }
    if (value["nullable"] === true && typeof out.type === "string") {
      out.type = [out.type, "null"];
    }
    return out;
  }

  private lookup(ref: string): JsonValue | undefined {
    if (!ref.startsWith("#")) {
      this.report(
        "remote_ref",
        ref,
        "references to other files or URLs aren't followed; cut to {}",
      );
      return undefined;
    }
    let current: JsonValue | undefined = this.document;
    for (const segment of ref.slice(1).split("/").slice(1)) {
      const key = decodeURIComponent(segment)
        .replaceAll("~1", "/")
        .replaceAll("~0", "~");
      current = isJsonRecord(current) ? current[key] : undefined;
    }
    if (current === undefined) {
      this.report("missing_ref", ref, "the reference points at nothing");
    }
    return current;
  }

  private report(
    kind: OpenApiDroppedItem["kind"],
    at: string,
    reason: string,
  ): void {
    const key = `${kind} ${at}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.dropped.push({ kind, at, reason });
  }
}

function withoutRef(value: Json): Json {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "$ref"),
  );
}

function descriptionOnly(value: Json): JsonSchemaObject {
  return typeof value["description"] === "string"
    ? { description: value["description"] }
    : {};
}
