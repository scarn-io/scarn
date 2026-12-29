/**
 * Post-processes the spec `@elysia/openapi` serves into the one written to
 * `packages/sdks/openapi.json`.
 *
 * zod writes every schema registered with an id (`.meta({ id })`) and every
 * recursive schema into a `$defs` block next to the route schema that uses
 * it, and `@hey-api/openapi-ts` can't resolve those refs. This moves named
 * definitions to `components/schemas/<id>` so they become named types, and
 * drops anonymous recursive ones (`z.json()`) to `{}` (`unknown`).
 *
 * Request bodies and parameters are converted with zod's input shape and
 * responses with its output shape. When one id has a different definition on
 * each side, the input one keeps the id and the output one is `<id>Output`.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type Io = "input" | "output";

const DEFS_REF_PREFIX = "#/$defs/";
const COMPONENTS_REF_PREFIX = "#/components/schemas/";
const ANONYMOUS_DEF_NAME = /^__schema\d+$/;
const PLACEHOLDER_SEPARATOR = "\u0000";

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decodePointerSegment = (segment: string): string =>
  decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~");

const mapJson = (
  node: Json,
  visit: (object: JsonObject) => Json | undefined,
): Json => {
  if (Array.isArray(node)) return node.map((item) => mapJson(item, visit));
  if (!isObject(node)) return node;
  const replaced = visit(node);
  if (replaced !== undefined) return replaced;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, mapJson(value, visit)]),
  );
};

const someJson = (
  node: Json,
  predicate: (object: JsonObject) => boolean,
): boolean => {
  if (Array.isArray(node))
    return node.some((item) => someJson(item, predicate));
  if (!isObject(node)) return false;
  return (
    predicate(node) ||
    Object.values(node).some((value) => someJson(value, predicate))
  );
};

const defsRefName = (object: JsonObject): string | undefined => {
  const ref = object["$ref"];
  if (typeof ref !== "string" || !ref.startsWith(DEFS_REF_PREFIX))
    return undefined;
  return decodePointerSegment(ref.slice(DEFS_REF_PREFIX.length));
};

const placeholder = (name: string, io: Io): string =>
  `${name}${PLACEHOLDER_SEPARATOR}${io}`;

const isCyclic = (name: string, defs: JsonObject): boolean => {
  const visited = new Set<string>();
  const reaches = (current: string): boolean => {
    if (visited.has(current)) return false;
    visited.add(current);
    const def = defs[current];
    if (def === undefined) return false;
    let found = false;
    someJson(def, (object) => {
      const target = defsRefName(object);
      if (target === undefined) return false;
      found = target === name || reaches(target);
      return found;
    });
    return found;
  };
  return reaches(name);
};

class NamedDefinitions {
  private readonly byPlaceholder = new Map<string, Json>();

  add(name: string, io: Io, definition: Json): void {
    const key = placeholder(name, io);
    const existing = this.byPlaceholder.get(key);
    if (
      existing !== undefined &&
      JSON.stringify(existing) !== JSON.stringify(definition)
    ) {
      throw new Error(
        `Schema id "${name}" has two different ${io} definitions in the spec. Each registered id must name one schema.`,
      );
    }
    this.byPlaceholder.set(key, definition);
  }

  componentNames(): Map<string, string> {
    const names = new Map<string, string>();
    for (const key of this.byPlaceholder.keys()) {
      const [name = "", io] = key.split(PLACEHOLDER_SEPARATOR);
      const input = this.byPlaceholder.get(placeholder(name, "input"));
      const output = this.byPlaceholder.get(placeholder(name, "output"));
      const differs =
        input !== undefined &&
        output !== undefined &&
        JSON.stringify(input) !== JSON.stringify(output);
      names.set(key, differs && io === "output" ? `${name}Output` : name);
    }
    return names;
  }

  entries(): [string, Json][] {
    return [...this.byPlaceholder.entries()];
  }
}

const rewriteScope = (
  scope: JsonObject,
  io: Io,
  named: NamedDefinitions,
): JsonObject => {
  const { $defs: rawDefs, ...rest } = scope;
  const defs = isObject(rawDefs) ? rawDefs : {};

  const rewrite = (node: Json, inlining: readonly string[]): Json =>
    mapJson(node, (object) => {
      const name = defsRefName(object);
      if (name === undefined) return undefined;
      if (!ANONYMOUS_DEF_NAME.test(name)) {
        return {
          ...object,
          $ref: COMPONENTS_REF_PREFIX + placeholder(name, io),
        };
      }
      const def = defs[name];
      if (
        def === undefined ||
        inlining.includes(name) ||
        isCyclic(name, defs)
      ) {
        return {};
      }
      return rewrite(def, [...inlining, name]);
    });

  for (const [name, def] of Object.entries(defs)) {
    if (!ANONYMOUS_DEF_NAME.test(name)) named.add(name, io, rewrite(def, []));
  }

  return rewrite(rest, []) as JsonObject;
};

const hoistDefs = (node: Json, io: Io, named: NamedDefinitions): Json => {
  if (Array.isArray(node))
    return node.map((item) => hoistDefs(item, io, named));
  if (!isObject(node)) return node;
  const scoped =
    "$defs" in node || defsRefName(node) !== undefined
      ? rewriteScope(node, io, named)
      : node;
  return Object.fromEntries(
    Object.entries(scoped).map(([key, value]) => [
      key,
      hoistDefs(value, key === "responses" ? "output" : io, named),
    ]),
  );
};

const resolvePlaceholders = (node: Json, names: Map<string, string>): Json =>
  mapJson(node, (object) => {
    const ref = object["$ref"];
    if (typeof ref !== "string" || !ref.includes(PLACEHOLDER_SEPARATOR)) {
      return undefined;
    }
    const key = ref.slice(COMPONENTS_REF_PREFIX.length);
    const name = names.get(key);
    if (name === undefined) {
      const [id = "", io] = key.split(PLACEHOLDER_SEPARATOR);
      throw new Error(
        `The spec references schema id "${id}" (${String(io)}) but never defines it. @elysia/openapi drops the definitions of a route's top-level body or response schema when that schema itself has an id: give the id to a schema it contains instead.`,
      );
    }
    return {
      ...Object.fromEntries(
        Object.entries(object)
          .filter(([key]) => key !== "$ref")
          .map(([key, value]) => [key, resolvePlaceholders(value, names)]),
      ),
      $ref: COMPONENTS_REF_PREFIX + name,
    };
  });

const removeInternalPaths = (spec: JsonObject): void => {
  const paths = spec["paths"];
  if (!isObject(paths)) return;
  for (const key of Object.keys(paths)) {
    if (key.includes("/internal/")) Reflect.deleteProperty(paths, key);
  }
};

/**
 * Removes machine-to-machine `/internal/` routes and moves every zod `$defs`
 * definition into `components/schemas`. Mutates and returns `spec`.
 */
export const fixSpec = (spec: JsonObject): JsonObject => {
  removeInternalPaths(spec);

  const named = new NamedDefinitions();
  const paths = hoistDefs(spec["paths"] ?? {}, "input", named);
  const components = hoistDefs(spec["components"] ?? {}, "input", named);

  const names = named.componentNames();
  spec["paths"] = resolvePlaceholders(paths, names);

  const resolvedComponents = isObject(components) ? components : {};
  const schemas = isObject(resolvedComponents["schemas"])
    ? resolvedComponents["schemas"]
    : {};
  for (const [key, definition] of named.entries()) {
    const name = names.get(key) ?? key;
    schemas[name] = definition;
  }
  const sortedSchemas = Object.fromEntries(
    Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b)),
  );
  spec["components"] = resolvePlaceholders(
    { ...resolvedComponents, schemas: sortedSchemas },
    names,
  );

  return spec;
};

/** Every `$ref` in `spec` that doesn't point into `components/schemas`, or points at a missing schema. */
export const findUnresolvedRefs = (spec: JsonObject): string[] => {
  const components = spec["components"];
  const schemas =
    isObject(components) && isObject(components["schemas"])
      ? components["schemas"]
      : {};
  const unresolved = new Set<string>();
  someJson(spec, (object) => {
    const ref = object["$ref"];
    if (typeof ref !== "string") return false;
    const name = ref.startsWith(COMPONENTS_REF_PREFIX)
      ? decodePointerSegment(ref.slice(COMPONENTS_REF_PREFIX.length))
      : undefined;
    if (name === undefined || !(name in schemas)) unresolved.add(ref);
    return false;
  });
  return [...unresolved];
};

export type { JsonObject as OpenApiSpec };
