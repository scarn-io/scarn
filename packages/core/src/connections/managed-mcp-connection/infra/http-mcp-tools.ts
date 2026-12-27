import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import {
  HTTP_OPERATION_METHODS,
  httpOperationReadOnly,
  httpOperationTool,
  type HttpOperation,
  type HttpOperationTool,
} from "@scarn/sdk/connectors";
import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import type { HttpConnectionDefinition } from "../domain/http-connection-definition";

/**
 * The tools an HTTP connection serves (ADR 0040, decisions 3 to 5 and 17):
 * one per operation, minus write operations on a read-only connection, plus
 * the generic `http_request` tool when the definition turns it on. Input is
 * checked against the tool's flat schema before anything is sent.
 */

export const HTTP_REQUEST_TOOL_NAME = "http_request";

export type HttpToolTarget =
  | { kind: "operation"; operation: HttpOperation }
  | { kind: "request"; methods: readonly string[] };

export type HttpToolLookup =
  | { ok: true; target: HttpToolTarget; tool: HttpOperationTool }
  | { ok: false; message: string };

/** The methods the generic tool may use: only `GET` on a read-only connection. */
export const httpRequestToolMethods = (
  definition: Pick<HttpConnectionDefinition, "readOnly">,
): readonly string[] =>
  definition.readOnly ? ["GET"] : HTTP_OPERATION_METHODS;

export const httpRequestTool = (
  definition: Pick<HttpConnectionDefinition, "readOnly" | "baseUrl">,
): HttpOperationTool => ({
  name: HTTP_REQUEST_TOOL_NAME,
  description: `Send a request to any path under ${definition.baseUrl}. Prefer the specific tools; use this only for endpoints they don't cover.`,
  inputSchema: {
    type: "object",
    properties: {
      method: { type: "string", enum: [...httpRequestToolMethods(definition)] },
      path: {
        type: "string",
        description: `Path relative to ${definition.baseUrl}, starting with "/"`,
      },
      query: {
        type: "object",
        description: "Query string parameters",
        additionalProperties: true,
      },
      body: { description: "JSON request body; not sent with GET" },
    },
    required: ["method", "path"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: definition.readOnly,
    destructiveHint: !definition.readOnly,
    openWorldHint: true,
  },
});

const servedOperations = (
  definition: HttpConnectionDefinition,
): HttpOperation[] =>
  definition.operations.filter(
    (operation) => !definition.readOnly || httpOperationReadOnly(operation),
  );

/** What `tools/list` returns for the connection. */
export const listHttpTools = (
  definition: HttpConnectionDefinition,
): HttpOperationTool[] => [
  ...servedOperations(definition).map(httpOperationTool),
  ...(definition.requestTool ? [httpRequestTool(definition)] : []),
];

/** The tool `name` calls, or why it can't be called. */
export const findHttpTool = (
  definition: HttpConnectionDefinition,
  name: string,
): HttpToolLookup => {
  if (name === HTTP_REQUEST_TOOL_NAME && definition.requestTool) {
    return {
      ok: true,
      target: { kind: "request", methods: httpRequestToolMethods(definition) },
      tool: httpRequestTool(definition),
    };
  }
  const operation = definition.operations.find(
    (candidate) => candidate.name === name,
  );
  if (operation === undefined) {
    return { ok: false, message: `Unknown tool: ${name}` };
  }
  if (definition.readOnly && !httpOperationReadOnly(operation)) {
    return {
      ok: false,
      message: `${name} changes data, and this connection is read-only. A project admin can turn on writes for it.`,
    };
  }
  return {
    ok: true,
    target: { kind: "operation", operation },
    tool: httpOperationTool(operation),
  };
};

const typeOf = (value: AnyJsonValue): string => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "number";
  }
  return typeof value;
};

const matchesType = (value: AnyJsonValue, type: string): boolean => {
  const actual = typeOf(value);
  return actual === type || (type === "number" && actual === "integer");
};

/** Problems with `value` against `schema`'s `type`, `enum`, `required` and `additionalProperties: false`, one level deep. */
const valueProblems = (
  at: string,
  value: AnyJsonValue,
  schema: JsonSchema | undefined,
): string[] => {
  if (schema === undefined || schema === true) return [];
  if (schema === false) return [`${at}: is not allowed`];
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(value, type))) {
      return [`${at}: must be ${types.join(" or ")}, got ${typeOf(value)}`];
    }
  }
  if (
    schema.enum !== undefined &&
    !schema.enum.some(
      (option) => JSON.stringify(option) === JSON.stringify(value),
    )
  ) {
    return [`${at}: must be one of ${JSON.stringify(schema.enum)}`];
  }
  return [];
};

/** Problems with a call's arguments against the tool's input schema; empty when they fit. */
export const httpToolInputProblems = (
  tool: HttpOperationTool,
  args: AnyJsonValue,
): string[] => {
  if (typeOf(args) !== "object") return ["arguments must be an object"];
  const input = args as AnyJsonObject;
  const { properties = {}, required = [] } = tool.inputSchema;
  const problems: string[] = [];
  for (const name of required) {
    if (input[name] === undefined) problems.push(`${name}: is required`);
  }
  for (const [name, value] of Object.entries(input)) {
    if (!Object.hasOwn(properties, name)) {
      problems.push(`${name}: is not a parameter of ${tool.name}`);
      continue;
    }
    problems.push(...valueProblems(name, value, properties[name]));
  }
  return problems;
};
