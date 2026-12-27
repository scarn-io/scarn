import { parse as parseYaml } from "yaml";
import {
  HTTP_OPERATION_METHODS,
  parseOpenApiText,
  type HttpOperation,
  type OpenApiAuthHint,
} from "@scarn/sdk/connectors";
import type { EditableHttpOperation } from "./http-operation-draft";

/**
 * Plain helpers for the web OpenAPI import (ADR 0040, decisions 20 to 24):
 * reading a spec's text, listing its operations for the tag picker, and
 * turning the importer's result into what the form holds.
 */

export const UNTAGGED = "(untagged)";

type SpecDocument = ReturnType<typeof parseOpenApiText>;
type YamlParser = NonNullable<Parameters<typeof parseOpenApiText>[1]>;

const yamlParser: YamlParser = (text) =>
  parseYaml(text) as ReturnType<YamlParser>;

export type SpecRead =
  { ok: true; document: SpecDocument } | { ok: false; message: string };

/** Parses a spec's text as JSON or YAML. */
export const readSpecText = (text: string, source: string): SpecRead => {
  try {
    return { ok: true, document: parseOpenApiText(text, yamlParser) };
  } catch (error) {
    return {
      ok: false,
      message: `${source} isn't JSON or YAML: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};

/** One operation as the tag picker lists it. */
export type SpecOperation = {
  key: string;
  method: string;
  path: string;
  operationId: string | undefined;
  summary: string | undefined;
  tags: string[];
};

const isRecord = (
  value: SpecDocument | undefined,
): value is Extract<SpecDocument, Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The spec's operations with their tags (`(untagged)` for none), in the
 * order the importer reads them. Path items behind a `$ref` aren't listed;
 * they are still imported when their tag is picked.
 */
export const listSpecOperations = (document: SpecDocument): SpecOperation[] => {
  const paths =
    isRecord(document) && isRecord(document["paths"]) ? document["paths"] : {};
  const operations: SpecOperation[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!isRecord(item)) continue;
    for (const [key, operation] of Object.entries(item)) {
      const method = key.toUpperCase();
      if (
        !isRecord(operation) ||
        !(HTTP_OPERATION_METHODS as readonly string[]).includes(method)
      ) {
        continue;
      }
      const tags = Array.isArray(operation["tags"])
        ? operation["tags"].filter((tag) => typeof tag === "string")
        : [];
      const operationId = operation["operationId"];
      const summary = operation["summary"];
      operations.push({
        key: `${method} ${path}`,
        method,
        path,
        operationId: typeof operationId === "string" ? operationId : undefined,
        summary: typeof summary === "string" ? summary : undefined,
        tags: tags.length > 0 ? tags : [UNTAGGED],
      });
    }
  }
  return operations;
};

/** How many listed operations a tag and operation-ID choice selects. */
export const chosenCount = (
  operations: readonly SpecOperation[],
  tags: ReadonlySet<string>,
  operationIds: ReadonlySet<string>,
): number =>
  operations.filter(
    (operation) =>
      operation.tags.some((tag) => tags.has(tag)) ||
      (operation.operationId !== undefined &&
        operationIds.has(operation.operationId)),
  ).length;

/** The importer's operations as the form holds them (mutable copies). */
export const editableOperations = (
  operations: readonly HttpOperation[],
): EditableHttpOperation[] =>
  structuredClone(operations) as unknown as EditableHttpOperation[];

/** An OAuth 2 suggestion with the authorization code flow's URLs. */
export type OAuthAuthHint = OpenApiAuthHint & {
  oauth2: { authorizationUrl: string; tokenUrl: string };
};

export const isOAuthAuthHint = (hint: OpenApiAuthHint): hint is OAuthAuthHint =>
  hint.oauth2?.authorizationUrl !== undefined &&
  hint.oauth2.tokenUrl !== undefined;

/**
 * The sign-in suggestion the form can apply: the first that fills the key's
 * templates, else the first OAuth 2 authorization code flow.
 */
export const usableAuthHint = (
  hints: readonly OpenApiAuthHint[],
): OpenApiAuthHint | undefined =>
  hints.find(
    (hint) =>
      hint.field !== undefined &&
      Object.keys({ ...hint.headers, ...hint.query }).length > 0,
  ) ?? hints.find(isOAuthAuthHint);

export const DROPPED_KIND_LABELS: Record<string, string> = {
  operation: "Operation",
  parameter: "Parameter",
  request_body: "Request body",
  callback: "Callback",
  server: "Server",
  remote_ref: "Remote $ref",
  missing_ref: "Missing $ref",
  cyclic_ref: "Cyclic $ref",
  deep_schema: "Deep schema",
};
