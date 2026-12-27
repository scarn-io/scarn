import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  HTTP_OPERATION_METHODS,
  httpOperationDestructive,
  httpOperationProblems,
  httpOperationReadOnly,
  httpOperationSchema,
  httpPathParamNames,
  type HttpOperation,
  type HttpOperationMethod,
  type HttpOperationProblemsOptions,
} from "@scarn/sdk/connectors";

/** An operation as the API takes and returns it (mutable arrays). */
export type EditableHttpOperation = NonNullable<
  ManagedConnectionContract["http"]
>["operations"][number];

/**
 * One operation as the web editor holds it while it is changed: plain
 * fields, plus `params` and the request body schema as JSON text.
 */
export type HttpOperationDraft = {
  name: string;
  method: HttpOperationMethod;
  path: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  params: string;
  body: string;
};

export const HTTP_METHODS = HTTP_OPERATION_METHODS;

export const emptyOperationDraft = (): HttpOperationDraft => ({
  name: "",
  method: "GET",
  path: "/",
  description: "",
  readOnly: true,
  destructive: false,
  params: "",
  body: "",
});

const json = (value: object | boolean) => JSON.stringify(value, null, 2);

export const draftFromOperation = (
  operation: HttpOperation,
): HttpOperationDraft => ({
  name: operation.name,
  method: operation.method,
  path: operation.path,
  description: operation.description,
  readOnly: httpOperationReadOnly(operation),
  destructive: httpOperationDestructive(operation),
  params: operation.params ? json(operation.params) : "",
  body: operation.body ? json(operation.body.schema) : "",
});

const parseJson = (
  text: string,
  label: string,
): { ok: true; value: unknown } | { ok: false; problem: string } => {
  if (text.trim() === "") return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, problem: `${label} isn't valid JSON` };
  }
};

/**
 * The operation a draft describes, or its problems. Path placeholders the
 * parameters don't declare are added as strings; `readOnly` and
 * `destructive` are kept only where they differ from the method's default.
 */
export const operationFromDraft = (
  draft: HttpOperationDraft,
  options: HttpOperationProblemsOptions = {},
):
  | { ok: true; operation: EditableHttpOperation }
  | { ok: false; problems: string[] } => {
  const params = parseJson(draft.params, "Parameters");
  const body = parseJson(draft.body, "Body schema");
  const syntax = [params, body].flatMap((item) =>
    item.ok ? [] : [item.problem],
  );
  if (syntax.length > 0) return { ok: false, problems: syntax };
  const declared =
    params.ok && params.value !== null && typeof params.value === "object"
      ? (params.value as Record<string, unknown>)
      : params.ok && params.value !== undefined
        ? null
        : {};
  if (declared === null) {
    return { ok: false, problems: ["Parameters must be a JSON object"] };
  }
  const pathParams = {
    ...(declared["path"] as Record<string, unknown> | undefined),
  };
  for (const name of httpPathParamNames(draft.path)) {
    pathParams[name] ??= { type: "string" };
  }
  const withPath =
    Object.keys(pathParams).length > 0
      ? { ...declared, path: pathParams }
      : declared;
  const base = { method: draft.method } as HttpOperation;
  const candidate = {
    name: draft.name.trim(),
    description: draft.description.trim(),
    method: draft.method,
    path: draft.path.trim(),
    ...(Object.keys(withPath).length > 0 ? { params: withPath } : {}),
    ...(body.ok && body.value !== undefined
      ? { body: { contentType: "application/json", schema: body.value } }
      : {}),
    ...(draft.readOnly !== httpOperationReadOnly(base)
      ? { readOnly: draft.readOnly }
      : {}),
    ...(draft.destructive !==
    httpOperationDestructive({ ...base, readOnly: draft.readOnly })
      ? { destructive: draft.destructive }
      : {}),
  };
  const parsed = httpOperationSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map(
        (issue) =>
          `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`,
      ),
    };
  }
  const problems = httpOperationProblems(parsed.data, options);
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, operation: parsed.data };
};
