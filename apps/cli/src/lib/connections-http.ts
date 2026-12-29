import { z } from "zod";
import type {
  PostApiProjectsByProjectIdHttpConnectionsByNameCallCliResponse,
  PutApiProjectsByProjectIdHttpConnectionsByNameCliData,
  PutApiProjectsByProjectIdHttpConnectionsByNameCliResponse,
} from "@scarn/sdk/client";
import {
  httpBaseUrlProblems,
  httpOperationSchema,
  httpOAuthCallbackUrl,
  httpOAuthProblems,
  httpOperationsProblems,
  HTTP_OAUTH_LOOPBACK_REDIRECT_URI,
} from "@scarn/sdk/connectors";
import { CliError } from "./cli-error";

/**
 * `scarn connections http save | test` (ADR 0040): save an HTTP connection
 * from a JSON file shaped like the `PUT http-connections/:name` body, checked
 * here first so a bad file never reaches the server; and call one of its tools
 * outside a run, through the relay's adapter, to check it before a run does.
 * The file only names project secrets; it never holds a value.
 */

export type HttpConnectionBody =
  PutApiProjectsByProjectIdHttpConnectionsByNameCliData["body"];

export type SavedHttpConnection =
  PutApiProjectsByProjectIdHttpConnectionsByNameCliResponse;

export type HttpToolResult =
  PostApiProjectsByProjectIdHttpConnectionsByNameCallCliResponse;

export interface HttpConnectionsApi {
  saveHttpConnection(input: {
    projectId: string;
    name: string;
    body: HttpConnectionBody;
  }): Promise<SavedHttpConnection>;
  callHttpConnectionTool(input: {
    projectId: string;
    name: string;
    tool: string;
    input: Record<string, unknown>;
  }): Promise<HttpToolResult>;
}

const PLACEHOLDER = /\{([^{}]*)\}/gu;

const templatesSchema = z.record(z.string().min(1), z.string().min(1));

const secretRefSchema = z.strictObject({ project: z.string().min(1) });

const oauthSchema = z.strictObject({
  authorizationUrl: z.string().min(1),
  tokenUrl: z.string().min(1),
  revocationUrl: z.string().min(1).optional(),
  scopes: z.array(z.string().min(1)).optional(),
  authorizeParams: z.record(z.string().min(1), z.string()).optional(),
  client: z.strictObject({
    clientId: z.string().min(1),
    clientSecret: secretRefSchema,
  }),
});

const fileSchema = z.strictObject({
  label: z.string().trim().min(1).max(200).optional(),
  baseUrl: z.string().min(1),
  operations: z.array(httpOperationSchema),
  requestTool: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  headers: templatesSchema.optional(),
  query: templatesSchema.optional(),
  fields: z.record(z.string().min(1), secretRefSchema).optional(),
  oauth: oauthSchema.optional(),
});

export { HTTP_OAUTH_LOOPBACK_REDIRECT_URI };

/** The placeholder `import-openapi` writes for the OAuth client ID. */
export const OAUTH_CLIENT_ID_PLACEHOLDER = "YOUR_CLIENT_ID";

/** The redirect URI a provider must allow for web sign-ins to `scarnBaseUrl`'s Scarn. */
export const httpOAuthRedirectUri = (scarnBaseUrl: string): string =>
  httpOAuthCallbackUrl(`${scarnBaseUrl.replace(/\/+$/u, "")}/api`);

function oauthProblems(
  body: HttpConnectionBody,
  oauth: z.infer<typeof oauthSchema>,
): string[] {
  const keyParts = [
    Object.keys(body.headers ?? {}).length > 0 ? "headers" : null,
    Object.keys(body.query ?? {}).length > 0 ? "query" : null,
    Object.keys(body.fields ?? {}).length > 0 ? "fields" : null,
  ].filter((part) => part !== null);
  return [
    ...(keyParts.length > 0
      ? [
          `oauth signs in instead of a key: remove ${keyParts.join(", ")} or remove oauth`,
        ]
      : []),
    ...httpOAuthProblems(oauth),
    ...(oauth.client.clientId === OAUTH_CLIENT_ID_PLACEHOLDER
      ? [
          `oauth.client.clientId is still ${OAUTH_CLIENT_ID_PLACEHOLDER}: set the client ID the provider gave you`,
        ]
      : []),
  ];
}

const invalid = (source: string, problems: readonly string[]) =>
  new CliError(
    "connection_definition_invalid",
    [`${source} can't be saved:`, ...problems.map((p) => `  - ${p}`)].join(
      "\n",
    ),
  );

function keyProblems(body: HttpConnectionBody): string[] {
  const templates = [
    ...Object.values(body.headers ?? {}),
    ...Object.values(body.query ?? {}),
  ];
  if (templates.length === 0) {
    return [
      'the key needs at least one header or query template, such as headers: { "Authorization": "Bearer {token}" }',
    ];
  }
  const used = new Set(
    templates.flatMap((template) =>
      [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ""),
    ),
  );
  const fields = Object.keys(body.fields ?? {});
  return [
    ...[...used]
      .filter((name) => !fields.includes(name))
      .map((name) => `{${name}} has no entry in fields`),
    ...fields
      .filter((name) => !used.has(name))
      .map((name) => `fields.${name} isn't used by any header or query key`),
  ];
}

/**
 * The file's body, or a {@link CliError} listing every problem: invalid JSON,
 * an unknown key or wrong type, a base URL that isn't public https, a
 * placeholder without a field (or an unused field), and the operations'
 * problems with the key's headers and query keys reserved.
 */
export function parseHttpConnectionFile(
  text: string,
  source: string,
): HttpConnectionBody {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw invalid(source, [
      `it isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    ]);
  }
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) {
    throw invalid(
      source,
      parsed.error.issues.map((issue) =>
        issue.path.length === 0
          ? issue.message
          : `${issue.path.join(".")}: ${issue.message}`,
      ),
    );
  }
  const body: HttpConnectionBody = parsed.data;
  const problems = [
    ...httpBaseUrlProblems(body.baseUrl),
    ...(parsed.data.oauth === undefined
      ? keyProblems(body)
      : oauthProblems(body, parsed.data.oauth)),
    ...httpOperationsProblems(body.operations, {
      reservedHeaders: Object.keys(body.headers ?? {}),
      reservedQuery: Object.keys(body.query ?? {}),
    }),
  ];
  if (problems.length > 0) throw invalid(source, problems);
  return body;
}

/** Lines describing a saved HTTP connection: its tools, key shape and advice; never a value. */
export function savedHttpConnectionLines(
  saved: SavedHttpConnection,
  scarnBaseUrl?: string,
): string[] {
  const http = saved.http;
  const operations = http?.operations.length ?? 0;
  const queryKeys = Object.keys(saved.query);
  return [
    `Saved the HTTP connection "${saved.name}" to ${http?.baseUrl ?? saved.resource}: ${String(operations)} operation${operations === 1 ? "" : "s"}${http?.readOnly === false ? ", writes allowed" : ", read-only"}${http?.requestTool ? ", with http_request" : ""}.`,
    ...Object.entries(saved.headers).map(
      ([header, template]) => `  header ${header}: ${template}`,
    ),
    ...Object.entries(saved.query).map(
      ([key, template]) => `  query ${key}: ${template}`,
    ),
    ...Object.entries(saved.fields).map(
      ([field, reference]) =>
        `  {${field}}: project secret ${reference.project}`,
    ),
    ...(queryKeys.length > 0
      ? [
          `Note: the key is sent in the URL (${queryKeys.join(", ")}), where the API's provider may log it. Prefer a header if the API accepts one.`,
        ]
      : []),
    ...saved.warnings.map((warning) => `Warning: ${warning}`),
    ...(saved.suggestedConnector === null
      ? []
      : [
          `Hint: ${saved.suggestedConnector.label} is in the catalog; \`scarn connections set-key ${saved.suggestedConnector.id}\` may serve it better.`,
        ]),
    ...(http?.oauth === undefined
      ? [
          `Check a tool with \`scarn connections http test ${saved.name} <tool>\`.`,
        ]
      : oauthNextSteps(saved.name, http.oauth, scarnBaseUrl)),
  ];
}

function oauthNextSteps(
  name: string,
  oauth: NonNullable<NonNullable<SavedHttpConnection["http"]>["oauth"]>,
  scarnBaseUrl: string | undefined,
): string[] {
  const callback =
    scarnBaseUrl === undefined
      ? "<Scarn API URL>/api/oauth/mcp/callback"
      : httpOAuthRedirectUri(scarnBaseUrl);
  return [
    `  OAuth 2: ${oauth.authorizationUrl} (client ${oauth.client.clientId}, secret from project secret ${oauth.client.clientSecret.project})${oauth.scopes.length > 0 ? `, scopes ${oauth.scopes.join(" ")}` : ""}`,
    `Sign in next with \`scarn connections connect ${name}\` (the connection serves nothing until then). The provider must allow the redirect ${HTTP_OAUTH_LOOPBACK_REDIRECT_URI} (any port) for the CLI, and ${callback} for the web app.`,
  ];
}

/** Saves the HTTP connection `name` from the file's text; `allowWrites` overrides the file's `readOnly`. */
export async function saveHttpConnectionFromFile(
  api: HttpConnectionsApi,
  input: {
    projectId: string;
    name: string;
    text: string;
    source: string;
    allowWrites: boolean;
  },
): Promise<SavedHttpConnection> {
  const body = parseHttpConnectionFile(input.text, input.source);
  return await api.saveHttpConnection({
    projectId: input.projectId,
    name: input.name,
    body: input.allowWrites ? { ...body, readOnly: false } : body,
  });
}

/** `--input`'s JSON object; empty when it's absent. */
export function parseToolInput(
  input: string | undefined,
): Record<string, unknown> {
  if (input === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    parsed = undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CliError(
      "invalid_usage",
      `--input must be a JSON object, such as --input '{"invoiceId":"in_1"}'.`,
    );
  }
  return parsed as Record<string, unknown>;
}

/** The tool result's text blocks, and any other block as JSON. */
export function toolResultText(result: HttpToolResult): string {
  return result.content
    .map((block) =>
      typeof block["text"] === "string"
        ? block["text"]
        : JSON.stringify(block, null, 2),
    )
    .join("\n");
}

/** The error a tool result with `isError` ends the command with, after its text is printed. */
export const toolResultError = (tool: string) =>
  new CliError(
    "connection_tool_error",
    `${tool} returned an error; its message is above.`,
  );
