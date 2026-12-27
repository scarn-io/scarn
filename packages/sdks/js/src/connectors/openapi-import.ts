/**
 * OpenAPI import (ADR 0040, decisions 20 to 24): an OpenAPI 3.0 or 3.1
 * document becomes a base URL, a list of `HttpOperation`s and sign-in
 * suggestions, with everything left out reported. A pure function of the
 * parsed document, so the CLI and the web app share it; the user edits the
 * result before anything is saved.
 */
import type {
  JsonObject,
  JsonValue,
} from "../contracts/pipeline-document/json";
import {
  HTTP_OPERATION_METHODS,
  HTTP_OPERATIONS_WARNING_THRESHOLD,
  httpOperationProblems,
  MAX_HTTP_OPERATIONS,
  type HttpOperation,
  type HttpOperationMethod,
} from "./http-operations";
import { ToolNamer } from "./openapi-names";
import {
  convertOpenApiOperation,
  type OpenApiCandidate,
} from "./openapi-operations";
import { isJsonRecord, OpenApiRefResolver } from "./openapi-refs";
import {
  chooseOpenApiServer,
  openApiAuthHints,
  openApiServerUrls,
} from "./openapi-servers-auth";
import type {
  OpenApiDroppedItem,
  OpenApiImportError,
  OpenApiImportErrorCode,
  OpenApiImportOptions,
  OpenApiImportResult,
  OpenApiTagCount,
} from "./openapi-types";

export * from "./openapi-types";

type Json = JsonObject;

const UNTAGGED = "(untagged)";
const UNSUPPORTED_METHODS = ["head", "options", "trace"];

/**
 * Parses a spec's text: JSON, or YAML through `parseYaml` (the SDK carries
 * no YAML parser; callers pass e.g. `parse` from the `yaml` package).
 * Throws when it is neither.
 */
export function parseOpenApiText(
  text: string,
  parseYaml?: (text: string) => JsonValue,
): JsonValue {
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{") || parseYaml === undefined) {
    try {
      return JSON.parse(text) as JsonValue;
    } catch (error) {
      if (parseYaml === undefined) {
        throw new Error(
          `The spec isn't valid JSON (${error instanceof Error ? error.message : String(error)}); YAML specs need a YAML parser`,
          { cause: error },
        );
      }
    }
  }
  return parseYaml(text);
}

/** Imports an already-parsed OpenAPI 3.x document. */
export function importOpenApi(
  document: JsonValue,
  options: OpenApiImportOptions = {},
): OpenApiImportResult {
  if (!isJsonRecord(document)) {
    return failure("invalid_spec", "The spec isn't a JSON or YAML object");
  }
  if (typeof document["swagger"] === "string") {
    return failure(
      "swagger_2",
      `This is a Swagger ${document["swagger"]} spec; convert it to OpenAPI 3 first, e.g. with \`npx swagger2openapi spec.json -o openapi.json\``,
    );
  }
  const version = document["openapi"];
  if (typeof version !== "string" || !/^3\.[01]\./u.test(`${version}.`)) {
    return failure(
      "invalid_spec",
      `Only OpenAPI 3.0 and 3.1 specs can be imported${typeof version === "string" ? `; this one is ${version}` : ' (no "openapi" version field)'}`,
    );
  }

  const dropped: OpenApiDroppedItem[] = [];
  const warnings: string[] = [];
  const resolver = new OpenApiRefResolver(document, dropped);
  const candidates = collectCandidates(document, resolver, dropped);
  const tags = tagCounts(candidates);
  const servers = openApiServerUrls(document["servers"], options.specUrl);
  const fail = (code: OpenApiImportErrorCode, message: string, count: number) =>
    failure(code, message, { tags, servers, operationCount: count });

  if (candidates.length === 0) {
    return fail("no_operations", "The spec has no operations to import", 0);
  }
  const filtered = !(
    (options.tags ?? []).length === 0 &&
    (options.operationIds ?? []).length === 0
  );
  const selected = filtered ? select(candidates, options) : candidates;
  if (!filtered && candidates.length > HTTP_OPERATIONS_WARNING_THRESHOLD) {
    return fail(
      "needs_filter",
      `The spec has ${String(candidates.length)} operations; pick at most ${String(MAX_HTTP_OPERATIONS)} (ideally ${String(HTTP_OPERATIONS_WARNING_THRESHOLD)} or fewer) by tag or operation ID`,
      candidates.length,
    );
  }
  if (selected.length === 0) {
    return fail(
      "no_operations",
      "No operation matches the tags or operation IDs given",
      0,
    );
  }
  if (selected.length > MAX_HTTP_OPERATIONS) {
    return fail(
      "too_many_operations",
      `${String(selected.length)} operations match; a connection holds at most ${String(MAX_HTTP_OPERATIONS)}. Pick fewer tags or operations`,
      selected.length,
    );
  }

  const server = chooseOpenApiServer(servers, options, dropped);
  if (!server.ok) return fail("no_server", server.message, selected.length);

  const operations: HttpOperation[] = [];
  for (const candidate of selected) {
    const operation = convertOpenApiOperation(candidate, {
      resolver,
      dropped,
      warnings,
    });
    if (operation === null) continue;
    const problems = httpOperationProblems(operation);
    if (problems.length > 0) {
      dropped.push({
        kind: "operation",
        at: `${candidate.method} ${candidate.path}`,
        reason: `it doesn't fit the operation format: ${problems.join("; ")}`,
      });
      continue;
    }
    operations.push(operation);
  }
  if (operations.length === 0) {
    return fail(
      "no_operations",
      "None of the selected operations could be imported; see what was dropped",
      selected.length,
    );
  }
  if (operations.length > HTTP_OPERATIONS_WARNING_THRESHOLD) {
    warnings.push(
      `${String(operations.length)} operations: agents choose tools badly from more than ${String(HTTP_OPERATIONS_WARNING_THRESHOLD)}; consider splitting them across connections`,
    );
  }

  const components = isJsonRecord(document["components"])
    ? document["components"]
    : {};
  const schemes = isJsonRecord(components["securitySchemes"])
    ? components["securitySchemes"]
    : {};
  return {
    ok: true,
    baseUrl: server.baseUrl,
    operations,
    dropped,
    warnings,
    authHints: openApiAuthHints(schemes, (value) => resolver.resolve(value)),
    servers,
    tags,
  };
}

function collectCandidates(
  document: Json,
  resolver: OpenApiRefResolver,
  dropped: OpenApiDroppedItem[],
): OpenApiCandidate[] {
  const namer = new ToolNamer();
  const candidates: OpenApiCandidate[] = [];
  const paths = isJsonRecord(document["paths"]) ? document["paths"] : {};
  for (const [path, rawItem] of Object.entries(paths)) {
    const pathItem = resolver.resolve(rawItem);
    if (pathItem === undefined) continue;
    for (const [key, operation] of Object.entries(pathItem)) {
      if (!isJsonRecord(operation)) continue;
      const method = key.toUpperCase();
      if (UNSUPPORTED_METHODS.includes(key)) {
        dropped.push({
          kind: "operation",
          at: `${method} ${path}`,
          reason: `${method} operations aren't supported`,
        });
        continue;
      }
      if (!isOperationMethod(method)) continue;
      const operationId =
        typeof operation["operationId"] === "string"
          ? operation["operationId"]
          : undefined;
      const tags = Array.isArray(operation["tags"])
        ? operation["tags"].filter((tag) => typeof tag === "string")
        : [];
      candidates.push({
        method,
        path,
        pathItem,
        operation,
        operationId,
        tags,
        name: namer.name(operationId, method, path),
      });
    }
  }
  return candidates;
}

function isOperationMethod(method: string): method is HttpOperationMethod {
  return (HTTP_OPERATION_METHODS as readonly string[]).includes(method);
}

function select(
  candidates: readonly OpenApiCandidate[],
  options: OpenApiImportOptions,
): OpenApiCandidate[] {
  const tags = new Set(options.tags ?? []);
  const ids = new Set(options.operationIds ?? []);
  return candidates.filter(
    (candidate) =>
      (candidate.tags.length === 0 ? tags.has(UNTAGGED) : false) ||
      candidate.tags.some((tag) => tags.has(tag)) ||
      (candidate.operationId !== undefined && ids.has(candidate.operationId)) ||
      ids.has(candidate.name),
  );
}

function tagCounts(candidates: readonly OpenApiCandidate[]): OpenApiTagCount[] {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    for (const tag of candidate.tags.length === 0
      ? [UNTAGGED]
      : candidate.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

function failure(
  code: OpenApiImportErrorCode,
  message: string,
  extra: Partial<Omit<OpenApiImportError, "ok" | "code" | "message">> = {},
): OpenApiImportError {
  return {
    ok: false,
    code,
    message,
    tags: extra.tags ?? [],
    servers: extra.servers ?? [],
    operationCount: extra.operationCount ?? 0,
  };
}
