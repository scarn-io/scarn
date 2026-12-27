/**
 * The HTTP operation format (ADR 0040): the one stored and shipped form of
 * an HTTP connector. Hand-written endpoint lists, OpenAPI imports and
 * catalog HTTP connectors all produce a list of `HttpOperation`s; the relay
 * serves each as an MCP tool and sends plain HTTP to the API.
 *
 * A tool's input is one flat object: path, query and header parameters by
 * name, plus `body` when the operation takes one. Credentials never appear
 * here; they come from the connection's sign-in method.
 */
import { z } from "zod";
import type {
  JsonSchema,
  JsonSchemaObject,
} from "../contracts/pipeline-document/json";
import {
  HTTP_PARAM_NAME_PATTERN,
  httpOperationPathProblems,
  httpPathTemplateProblems,
} from "./http-urls";

export const HTTP_OPERATION_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
] as const;

export type HttpOperationMethod = (typeof HTTP_OPERATION_METHODS)[number];

/** Most operations one connection may hold. */
export const MAX_HTTP_OPERATIONS = 100;

/** Above this many operations the web app suggests splitting the connection. */
export const HTTP_OPERATIONS_WARNING_THRESHOLD = 40;

/** Descriptions shorter than this are flagged, not refused. */
export const HTTP_OPERATION_SHORT_DESCRIPTION = 20;

export const MAX_HTTP_OPERATION_DESCRIPTION = 4000;

export type HttpOperationParams = {
  readonly path?: Readonly<Record<string, JsonSchema>>;
  readonly query?: Readonly<Record<string, JsonSchema>>;
  /** Never auth headers: credentials come from the sign-in method. */
  readonly header?: Readonly<Record<string, JsonSchema>>;
  /** Query and header parameters the caller must pass; path parameters always are. */
  readonly required?: readonly string[];
};

export type HttpOperationBody = {
  readonly contentType: "application/json";
  readonly schema: JsonSchema;
  /** Default `true`. */
  readonly required?: boolean;
};

export type HttpOperation = {
  /** The tool name: snake_case, unique per connection. */
  readonly name: string;
  /** What the agent reads; empty falls back to `"<METHOD> <path>"`. */
  readonly description: string;
  readonly method: HttpOperationMethod;
  /** Relative to the connection's `baseUrl`, e.g. `/invoices/{invoiceId}/refunds`. */
  readonly path: string;
  readonly params?: HttpOperationParams;
  readonly body?: HttpOperationBody;
  /** Default: `true` for `GET`, `false` otherwise. */
  readonly readOnly?: boolean;
  /** Default: `true` for a `DELETE` that isn't read-only. */
  readonly destructive?: boolean;
};

export type HttpToolAnnotations = {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly openWorldHint: true;
};

/** An operation as MCP `tools/list` returns it and the lock file records it. */
export type HttpOperationTool = {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly annotations: HttpToolAnnotations;
};

export type HttpOperationProblemsOptions = {
  /** Headers the sign-in method sets; an operation may not declare them. */
  readonly reservedHeaders?: readonly string[];
  /** Query keys the sign-in method fills; an operation may not declare them. */
  readonly reservedQuery?: readonly string[];
};

const TOOL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u;
const MAX_TOOL_NAME_LENGTH = 64;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u;
const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "host",
  "content-length",
  "content-type",
  "transfer-encoding",
  "connection",
  "te",
  "upgrade",
  "forwarded",
]);
const AUTH_HEADER_PATTERN = /auth|token|secret|api-?key|cookie/iu;

const jsonSchemaSchema = z.union([
  z.boolean(),
  z.record(z.string(), z.unknown()),
]) as unknown as z.ZodType<JsonSchema>;

const paramsRecordSchema = z.record(z.string(), jsonSchemaSchema);

/** The stored shape of one operation; `httpOperationProblems` checks the rest. */
export const httpOperationSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  method: z.enum(HTTP_OPERATION_METHODS),
  path: z.string(),
  params: z
    .strictObject({
      path: paramsRecordSchema.optional(),
      query: paramsRecordSchema.optional(),
      header: paramsRecordSchema.optional(),
      required: z.array(z.string()).optional(),
    })
    .optional(),
  body: z
    .strictObject({
      contentType: z.literal("application/json"),
      schema: jsonSchemaSchema,
      required: z.boolean().optional(),
    })
    .optional(),
  readOnly: z.boolean().optional(),
  destructive: z.boolean().optional(),
}) satisfies z.ZodType<HttpOperation>;

/** A connection's operations, with every problem from `httpOperationsProblems` as an issue. */
export const httpOperationsSchema: z.ZodType<readonly HttpOperation[]> = z
  .array(httpOperationSchema)
  .superRefine((operations, context) => {
    for (const message of httpOperationsProblems(operations)) {
      context.addIssue({ code: "custom", message });
    }
  });

/** Whether the operation is read-only, after defaults. */
export function httpOperationReadOnly(operation: HttpOperation): boolean {
  return operation.readOnly ?? operation.method === "GET";
}

/** Whether the operation is destructive, after defaults. */
export function httpOperationDestructive(operation: HttpOperation): boolean {
  return (
    operation.destructive ??
    (!httpOperationReadOnly(operation) && operation.method === "DELETE")
  );
}

/** Every problem with one operation; empty when it is valid. */
export function httpOperationProblems(
  operation: HttpOperation,
  options: HttpOperationProblemsOptions = {},
): string[] {
  const problems: string[] = [];

  if (
    !TOOL_NAME_PATTERN.test(operation.name) ||
    operation.name.length > MAX_TOOL_NAME_LENGTH
  ) {
    problems.push(
      `name "${operation.name}" must be snake_case, at most ${String(MAX_TOOL_NAME_LENGTH)} characters`,
    );
  }
  if (operation.description.length > MAX_HTTP_OPERATION_DESCRIPTION) {
    problems.push(
      `description must be at most ${String(MAX_HTTP_OPERATION_DESCRIPTION)} characters`,
    );
  }
  problems.push(...httpOperationPathProblems(operation.path));

  const params = operation.params ?? {};
  const headerParams = Object.keys(params.header ?? {});
  problems.push(
    ...httpPathTemplateProblems(operation.path, Object.keys(params.path ?? {})),
  );

  const owners = new Map<string, string>();
  const claim = (name: string, location: string) => {
    const other = owners.get(name);
    if (other !== undefined) {
      problems.push(
        `params.${location}.${name}: clashes with params.${other}.${name}`,
      );
    }
    owners.set(name, location);
  };

  const reservedQuery = new Set(options.reservedQuery ?? []);
  for (const location of ["path", "query"] as const) {
    for (const [name, schema] of Object.entries(params[location] ?? {})) {
      const at = `params.${location}.${name}`;
      if (!HTTP_PARAM_NAME_PATTERN.test(name)) {
        problems.push(
          `${at}: name must start with a letter or underscore and use letters, digits, "_", "-", ".", "[" or "]"`,
        );
      }
      if (location === "path" && isStructuredSchema(schema)) {
        problems.push(`${at}: must be a scalar, not an object or array`);
      }
      if (location === "query" && reservedQuery.has(name)) {
        problems.push(`${at}: the sign-in method fills this query key`);
      }
      claim(name, location);
    }
  }

  const reservedHeaders = new Set(
    (options.reservedHeaders ?? []).map((header) => header.toLowerCase()),
  );
  for (const name of headerParams) {
    if (!HEADER_NAME_PATTERN.test(name)) {
      problems.push(
        `params.header.${name}: must be a header name of letters, digits and "-"`,
      );
    }
    const lower = name.toLowerCase();
    if (isConnectionOwnedHeader(name)) {
      problems.push(
        `params.header.${name}: credentials and transport headers come from the connection, not the operation`,
      );
    } else if (reservedHeaders.has(lower)) {
      problems.push(
        `params.header.${name}: the sign-in method sets this header`,
      );
    }
    if (isStructuredSchema(params.header?.[name])) {
      problems.push(
        `params.header.${name}: must be a scalar, not an object or array`,
      );
    }
    claim(name, "header");
  }

  for (const name of params.required ?? []) {
    const location = owners.get(name);
    if (location === undefined) {
      problems.push(`params.required: "${name}" is not a parameter`);
    } else if (location === "path") {
      problems.push(
        `params.required: "${name}" is a path parameter, which is always required`,
      );
    }
  }

  if (operation.body !== undefined) {
    const other = owners.get("body");
    if (other !== undefined) {
      problems.push(
        `params.${other}.body: clashes with the request body's "body" input`,
      );
    }
    if (operation.method === "GET") {
      problems.push("body: a GET operation can't take a body");
    }
  }

  if (operation.readOnly === true && operation.destructive === true) {
    problems.push("an operation can't be both readOnly and destructive");
  }
  return problems;
}

/**
 * Every problem with a connection's operations: each operation's problems
 * (prefixed with its name), repeated names and the count limit.
 */
export function httpOperationsProblems(
  operations: readonly HttpOperation[],
  options: HttpOperationProblemsOptions = {},
): string[] {
  const problems: string[] = [];
  if (operations.length === 0) {
    problems.push("operations must list at least one");
  }
  if (operations.length > MAX_HTTP_OPERATIONS) {
    problems.push(
      `operations: at most ${String(MAX_HTTP_OPERATIONS)}, got ${String(operations.length)}; split them across connections`,
    );
  }
  const names = new Set<string>();
  operations.forEach((operation, index) => {
    const at = `operations[${String(index)}] (${operation.name})`;
    if (names.has(operation.name)) {
      problems.push(`${at}: name "${operation.name}" is repeated`);
    }
    names.add(operation.name);
    for (const problem of httpOperationProblems(operation, options)) {
      problems.push(`${at}: ${problem}`);
    }
  });
  return problems;
}

/**
 * Advice that doesn't block saving: a missing or short description, or more
 * operations than agents choose well from.
 */
export function httpOperationsWarnings(
  operations: readonly HttpOperation[],
): string[] {
  const warnings: string[] = [];
  if (operations.length > HTTP_OPERATIONS_WARNING_THRESHOLD) {
    warnings.push(
      `${String(operations.length)} operations: agents choose tools badly from more than ${String(HTTP_OPERATIONS_WARNING_THRESHOLD)}; consider splitting the connection`,
    );
  }
  for (const operation of operations) {
    if (
      operation.description.trim().length < HTTP_OPERATION_SHORT_DESCRIPTION
    ) {
      warnings.push(
        `${operation.name}: the description is missing or short; agents pick tools by it`,
      );
    }
  }
  return warnings;
}

/** The MCP tool an operation is served as: name, description, flat input schema and annotations. */
export function httpOperationTool(operation: HttpOperation): HttpOperationTool {
  const params = operation.params ?? {};
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  const optionalRequired = new Set(params.required ?? []);

  for (const [name, schema] of Object.entries(params.path ?? {})) {
    properties[name] = structuredClone(schema);
    required.push(name);
  }
  for (const location of [params.query, params.header]) {
    for (const [name, schema] of Object.entries(location ?? {})) {
      properties[name] = structuredClone(schema);
      if (optionalRequired.has(name)) required.push(name);
    }
  }
  if (operation.body !== undefined) {
    properties["body"] = structuredClone(operation.body.schema);
    if (operation.body.required ?? true) required.push("body");
  }

  const readOnly = httpOperationReadOnly(operation);
  const description = operation.description.trim();
  return {
    name: operation.name,
    description:
      description === ""
        ? `${operation.method} ${operation.path}`
        : description,
    inputSchema: {
      type: "object",
      properties,
      ...(required.length === 0 ? {} : { required }),
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: readOnly ? false : httpOperationDestructive(operation),
      openWorldHint: true,
    },
  };
}

/** Whether a header is the connection's to set (credentials, transport), never an operation's. */
export function isConnectionOwnedHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return FORBIDDEN_HEADERS.has(lower) || AUTH_HEADER_PATTERN.test(lower);
}

/** Whether a schema describes an object or array rather than a scalar. */
export function isStructuredSchema(schema: JsonSchema | undefined): boolean {
  if (typeof schema !== "object") return false;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return (
    types.includes("object") ||
    types.includes("array") ||
    schema.properties !== undefined ||
    schema.items !== undefined
  );
}
