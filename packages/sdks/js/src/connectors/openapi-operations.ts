/**
 * One OpenAPI operation as an `HttpOperation` (decisions 22 and 24):
 * parameters merged from the path item, path parameters renamed where the
 * operation format needs it, JSON request bodies only, and everything left
 * out reported.
 */
import type {
  JsonObject,
  JsonSchema,
  JsonValue,
} from "../contracts/pipeline-document/json";
import {
  HTTP_OPERATION_SHORT_DESCRIPTION,
  isConnectionOwnedHeader,
  isStructuredSchema,
  type HttpOperation,
  type HttpOperationBody,
  type HttpOperationMethod,
} from "./http-operations";
import { HTTP_PARAM_NAME_PATTERN } from "./http-urls";
import { pathParamName } from "./openapi-names";
import { isJsonRecord, type OpenApiRefResolver } from "./openapi-refs";
import type { OpenApiDroppedItem } from "./openapi-types";

type Json = JsonObject;

const MAX_IMPORTED_DESCRIPTION = 1000;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u;
const JSON_MEDIA_TYPE = /^application\/(?:[\w.+-]+\+)?json\s*(?:;.*)?$/iu;

/** An operation found in the spec, before conversion. */
export type OpenApiCandidate = {
  readonly method: HttpOperationMethod;
  readonly path: string;
  readonly pathItem: Json;
  readonly operation: Json;
  readonly operationId: string | undefined;
  readonly tags: readonly string[];
  readonly name: string;
};

export type ConvertContext = {
  readonly resolver: OpenApiRefResolver;
  readonly dropped: OpenApiDroppedItem[];
  readonly warnings: string[];
};

type Param = {
  name: string;
  location: string;
  schema: JsonSchema;
  required: boolean;
};

/** The operation, or null when it can't be imported (and is reported). */
export function convertOpenApiOperation(
  candidate: OpenApiCandidate,
  context: ConvertContext,
): HttpOperation | null {
  const { method, path, operation } = candidate;
  const at = `${method} ${path}`;
  const drop = (
    kind: OpenApiDroppedItem["kind"],
    where: string,
    reason: string,
  ) => context.dropped.push({ kind, at: where, reason });

  for (const name of Object.keys(recordOf(operation["callbacks"]))) {
    drop("callback", `${at} callbacks.${name}`, "callbacks aren't imported");
  }
  for (const level of [candidate.pathItem, operation]) {
    if (Array.isArray(level["servers"]) && level["servers"].length > 0) {
      drop(
        "server",
        `${at} servers`,
        "a connection has one base URL; per-operation servers are ignored",
      );
    }
  }

  const body = requestBody(candidate, context, drop);
  if (body === "drop") return null;

  const query: Record<string, JsonSchema> = {};
  const header: Record<string, JsonSchema> = {};
  const required: string[] = [];
  const declaredPath = new Map<string, Param>();
  for (const param of mergedParameters(candidate, context)) {
    const where = `${at} ${param.location}.${param.name}`;
    if (param.location === "path") {
      declaredPath.set(param.name, param);
    } else if (param.location === "query") {
      if (!HTTP_PARAM_NAME_PATTERN.test(param.name)) {
        drop("parameter", where, "the name isn't one a tool input can use");
      } else if (param.name === "body" && body !== undefined) {
        drop(
          "parameter",
          where,
          'clashes with the request body\'s "body" input',
        );
      } else {
        query[param.name] = param.schema;
        if (param.required) required.push(param.name);
      }
    } else if (param.location === "header") {
      if (
        isConnectionOwnedHeader(param.name) ||
        /api[-_]?key/iu.test(param.name)
      ) {
        drop(
          "parameter",
          where,
          "credentials and transport headers come from the connection's sign-in method",
        );
      } else if (!HEADER_NAME_PATTERN.test(param.name) || param.name in query) {
        drop("parameter", where, "the header name can't be a tool input");
      } else if (isStructuredSchema(param.schema)) {
        drop("parameter", where, "header parameters must be scalars");
      } else {
        header[param.name] = param.schema;
        if (param.required) required.push(param.name);
      }
    } else {
      drop("parameter", where, `${param.location} parameters aren't supported`);
    }
  }

  const taken = new Set([...Object.keys(query), ...Object.keys(header)]);
  const pathParams: Record<string, JsonSchema> = {};
  const renamed = new Map<string, string>();
  const finalPath = path.replace(
    /\{([^{}]*)\}/gu,
    (_match, original: string) => {
      let name = renamed.get(original);
      if (name === undefined) {
        name = pathParamName(original, taken);
        taken.add(name);
        renamed.set(original, name);
        const declared = declaredPath.get(original);
        let schema: JsonSchema = declared?.schema ?? { type: "string" };
        if (declared === undefined) {
          context.warnings.push(
            `${at}: {${original}} isn't declared as a path parameter; imported as a string`,
          );
        } else if (isStructuredSchema(schema)) {
          context.warnings.push(
            `${at}: path parameter {${original}} isn't a scalar; imported as a string`,
          );
          schema = { type: "string" };
        }
        pathParams[name] = schema;
        if (name !== original) {
          context.warnings.push(
            `${at}: path parameter {${original}} is the tool input "${name}"`,
          );
        }
      }
      return `{${name}}`;
    },
  );
  for (const name of declaredPath.keys()) {
    if (!renamed.has(name)) {
      drop(
        "parameter",
        `${at} path.${name}`,
        "the path has no {" + name + "} placeholder",
      );
    }
  }

  const params = {
    ...(Object.keys(pathParams).length === 0 ? {} : { path: pathParams }),
    ...(Object.keys(query).length === 0 ? {} : { query }),
    ...(Object.keys(header).length === 0 ? {} : { header }),
    ...(required.length === 0 ? {} : { required }),
  };
  return {
    name: candidate.name,
    description: describe(candidate, context.warnings),
    method,
    path: finalPath,
    ...(Object.keys(params).length === 0 ? {} : { params }),
    ...(body === undefined ? {} : { body }),
  };
}

function describe(candidate: OpenApiCandidate, warnings: string[]): string {
  const summary = stringOf(candidate.operation["summary"]).trim();
  const details = stringOf(candidate.operation["description"]).trim();
  const fallback = `${candidate.method} ${candidate.path}`;
  let text =
    summary === "" || details.startsWith(summary)
      ? details || summary
      : details === ""
        ? summary
        : `${summary}\n\n${details}`;
  if (text.length > MAX_IMPORTED_DESCRIPTION) {
    text = `${text.slice(0, MAX_IMPORTED_DESCRIPTION - 1).trimEnd()}…`;
  }
  if (text.length >= HTTP_OPERATION_SHORT_DESCRIPTION) return text;
  warnings.push(
    `${candidate.name}: the spec's description is ${text === "" ? "missing" : "short"}; agents pick tools by it, so write one before saving`,
  );
  return text === "" ? fallback : `${text} (${fallback})`;
}

function mergedParameters(
  candidate: OpenApiCandidate,
  context: ConvertContext,
): Param[] {
  const merged = new Map<string, Json>();
  for (const level of [candidate.pathItem, candidate.operation]) {
    for (const raw of Array.isArray(level["parameters"])
      ? level["parameters"]
      : []) {
      const param = context.resolver.resolve(raw);
      if (param === undefined || typeof param["name"] !== "string") continue;
      merged.set(`${stringOf(param["in"])}:${param["name"]}`, param);
    }
  }
  return [...merged.values()].map((param) => {
    let source: JsonValue | undefined = param["schema"];
    if (source === undefined) {
      const content = recordOf(param["content"]);
      const key = Object.keys(content).find((type) =>
        JSON_MEDIA_TYPE.test(type),
      );
      source = key === undefined ? {} : recordOf(content[key])["schema"];
    }
    let schema = context.resolver.schema(source ?? {});
    const description = stringOf(param["description"]).trim();
    if (
      description !== "" &&
      typeof schema === "object" &&
      schema.description === undefined
    ) {
      schema = { ...schema, description };
    }
    return {
      name: stringOf(param["name"]),
      location: stringOf(param["in"]),
      schema,
      required: param["required"] === true,
    };
  });
}

function requestBody(
  candidate: OpenApiCandidate,
  context: ConvertContext,
  drop: (
    kind: OpenApiDroppedItem["kind"],
    where: string,
    reason: string,
  ) => void,
): HttpOperationBody | "drop" | undefined {
  if (candidate.operation["requestBody"] === undefined) return undefined;
  const at = `${candidate.method} ${candidate.path}`;
  const body = context.resolver.resolve(candidate.operation["requestBody"]);
  if (body === undefined) return undefined;
  const isRequired = body["required"] === true;
  if (candidate.method === "GET") {
    drop(
      "request_body",
      `${at} requestBody`,
      "a GET operation can't take a body",
    );
    return undefined;
  }
  const content = recordOf(body["content"]);
  const types = Object.keys(content);
  const jsonType = types.find((type) => JSON_MEDIA_TYPE.test(type));
  if (jsonType === undefined) {
    const reason = `only JSON bodies are imported; this one is ${types.join(", ") || "undeclared"}`;
    if (isRequired) {
      drop("operation", at, `${reason}, and it is required`);
      return "drop";
    }
    drop(
      "request_body",
      `${at} requestBody`,
      `${reason}; imported without a body`,
    );
    return undefined;
  }
  let schema = context.resolver.schema(
    recordOf(content[jsonType])["schema"] ?? {},
  );
  const description = stringOf(body["description"]).trim();
  if (
    description !== "" &&
    typeof schema === "object" &&
    schema.description === undefined
  ) {
    schema = { ...schema, description };
  }
  return {
    contentType: "application/json",
    schema,
    ...(isRequired ? {} : { required: false }),
  };
}

function recordOf(value: JsonValue | undefined): Json {
  return isJsonRecord(value) ? value : {};
}

function stringOf(value: JsonValue | undefined): string {
  return typeof value === "string" ? value : "";
}
