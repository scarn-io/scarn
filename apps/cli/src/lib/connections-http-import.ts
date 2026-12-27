import {
  importOpenApi,
  parseOpenApiText,
  type OpenApiImport,
  type OpenApiImportOptions,
} from "@scarn/sdk/connectors";
import { CliError } from "./cli-error";
import {
  HTTP_OAUTH_LOOPBACK_REDIRECT_URI,
  httpOAuthRedirectUri,
  OAUTH_CLIENT_ID_PLACEHOLDER,
  type HttpConnectionBody,
} from "./connections-http";

/**
 * `scarn connections http import-openapi` (ADR 0040, decisions 20 to 24):
 * read an OpenAPI 3 spec from a file or https URL, import it with the SDK,
 * and build the connection file `connections http save` reads, read-only,
 * with the first usable sign-in suggestion pre-filled: an API key or bearer
 * token when the spec has one, else an OAuth 2 authorization code flow with
 * a placeholder client. Nothing is sent to Scarn; the user edits the file,
 * then saves it.
 */

export type ReadSpec = (source: string) => Promise<string>;

export type ImportedConnectionFile = {
  readonly result: OpenApiImport;
  readonly body: HttpConnectionBody;
  /** The project secret the sign-in suggestion reads, if any. */
  readonly secretName: string | undefined;
  /** Whether the file signs in with OAuth 2 rather than a key. */
  readonly oauth: boolean;
};

/** Reads a spec from an `https://` URL or a local file. */
export const readSpecSource =
  (readFile: (file: string) => Promise<string>): ReadSpec =>
  async (source) => {
    if (/^https?:\/\//iu.test(source)) {
      if (!source.toLowerCase().startsWith("https://")) {
        throw new CliError(
          "connection_definition_invalid",
          `Fetch the spec over https, not ${source}`,
        );
      }
      let response: Response;
      try {
        response = await fetch(source, { redirect: "follow" });
      } catch (error) {
        throw new CliError(
          "connection_request_failed",
          `Couldn't fetch ${source}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!response.ok) {
        throw new CliError(
          "connection_request_failed",
          `Couldn't fetch ${source}: HTTP ${String(response.status)}`,
        );
      }
      return response.text();
    }
    try {
      return await readFile(source);
    } catch (error) {
      throw new CliError(
        "file_not_found",
        `Couldn't read ${source}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

/** `--server` as given: a number is an index into the spec's `servers`. */
export function serverOption(
  server: string | undefined,
): OpenApiImportOptions["server"] {
  if (server === undefined) return undefined;
  return /^\d+$/u.test(server) ? Number(server) : server;
}

/** The project secret name a connection's key goes in: `ACME_API_KEY`. */
export function secretNameFor(name: string): string {
  const upper = name.toUpperCase().replace(/[^A-Z0-9]+/gu, "_");
  return `${upper.replace(/^_+|_+$/gu, "") || "HTTP"}_API_KEY`;
}

/** The project secret name an OAuth client's secret goes in: `ACME_CLIENT_SECRET`. */
export function clientSecretNameFor(name: string): string {
  return secretNameFor(name).replace(/_API_KEY$/u, "_CLIENT_SECRET");
}

/** Imports the spec's text into a connection file, or throws a CliError. */
export function importOpenApiConnection(input: {
  text: string;
  source: string;
  name: string;
  options: OpenApiImportOptions;
  /** Which sign-in to pre-fill; by default a key when the spec has one, else OAuth 2. */
  auth?: "key" | "oauth";
  parseYaml: NonNullable<Parameters<typeof parseOpenApiText>[1]>;
}): ImportedConnectionFile {
  let document: ReturnType<typeof parseOpenApiText>;
  try {
    document = parseOpenApiText(input.text, input.parseYaml);
  } catch (error) {
    throw new CliError(
      "connection_definition_invalid",
      `${input.source} isn't JSON or YAML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const specUrl = /^https:\/\//iu.test(input.source) ? input.source : undefined;
  const result = importOpenApi(document, { ...input.options, specUrl });
  if (!result.ok) {
    const lines = [result.message];
    if (
      result.code === "needs_filter" ||
      result.code === "too_many_operations" ||
      result.code === "no_operations"
    ) {
      if (result.tags.length > 0) {
        lines.push(
          "",
          "Operations by tag (pick with --tag, or --operation <operationId>):",
        );
        for (const tag of result.tags) {
          lines.push(`  ${tag.name}: ${String(tag.count)}`);
        }
      }
    }
    if (result.code === "no_server" && result.servers.length > 0) {
      lines.push("", "Servers in the spec (pick with --server <index|url>):");
      result.servers.forEach((url, index) => {
        lines.push(`  ${String(index)}: ${url}`);
      });
    }
    throw new CliError("connection_definition_invalid", lines.join("\n"));
  }

  const hint =
    input.auth === "oauth"
      ? undefined
      : result.authHints.find((candidate) => candidate.field !== undefined);
  const oauthHint =
    hint === undefined && input.auth !== "key"
      ? result.authHints.find(
          (candidate) =>
            candidate.oauth2?.authorizationUrl !== undefined &&
            candidate.oauth2.tokenUrl !== undefined,
        )?.oauth2
      : undefined;
  if (input.auth === "oauth" && oauthHint === undefined) {
    throw new CliError(
      "connection_definition_invalid",
      `${input.source} has no OAuth 2 authorization code flow (with an authorization and token URL) in its securitySchemes; leave out --auth oauth and set oauth in the file by hand.`,
    );
  }
  const base = {
    baseUrl: result.baseUrl,
    operations: result.operations,
    requestTool: false,
    readOnly: true,
  };
  if (
    oauthHint?.authorizationUrl !== undefined &&
    oauthHint.tokenUrl !== undefined
  ) {
    const secretName = clientSecretNameFor(input.name);
    const body = {
      ...base,
      oauth: {
        authorizationUrl: oauthHint.authorizationUrl,
        tokenUrl: oauthHint.tokenUrl,
        scopes: [...oauthHint.scopes],
        client: {
          clientId: OAUTH_CLIENT_ID_PLACEHOLDER,
          clientSecret: { project: secretName },
        },
      },
    } as HttpConnectionBody;
    return { result, body, secretName, oauth: true };
  }
  const secretName = hint === undefined ? undefined : secretNameFor(input.name);
  const body = {
    ...base,
    headers: { ...hint?.headers },
    query: { ...hint?.query },
    fields:
      hint?.field === undefined || secretName === undefined
        ? {}
        : { [hint.field]: { project: secretName } },
  } as HttpConnectionBody;
  return { result, body, secretName, oauth: false };
}

/** What the import printed: counts, warnings, dropped items, hints, next step. */
export function importedConnectionLines(
  imported: ImportedConnectionFile,
  input: { name: string; out: string; scarnBaseUrl?: string },
): string[] {
  const { result, secretName } = imported;
  const count = result.operations.length;
  const lines = [
    `Imported ${String(count)} operation${count === 1 ? "" : "s"} from ${result.baseUrl} into ${input.out} (read-only; nothing was saved to Scarn).`,
  ];
  if (result.warnings.length > 0) {
    lines.push(
      "",
      "Warnings:",
      ...result.warnings.map((warning) => `  - ${warning}`),
    );
  }
  if (result.dropped.length > 0) {
    lines.push(
      "",
      "Left out:",
      ...result.dropped.map((item) => `  - ${item.at}: ${item.reason}`),
    );
  }
  if (result.authHints.length > 0) {
    lines.push(
      "",
      "Sign-in suggestions from the spec:",
      ...result.authHints.map(
        (hint) => `  - ${hint.scheme}: ${hint.description}`,
      ),
    );
  }
  lines.push("");
  if (imported.oauth) {
    lines.push(
      `It signs in with OAuth 2. Register Scarn as a confidential client (authorization code) with the provider, then in ${input.out} replace ${OAUTH_CLIENT_ID_PLACEHOLDER} with the client ID and save the client secret as the project secret ${secretName ?? ""} (project settings → Secrets).`,
      `The provider must allow these redirect URIs: ${input.scarnBaseUrl === undefined ? "<Scarn API URL>/api/oauth/mcp/callback" : httpOAuthRedirectUri(input.scarnBaseUrl)} (web sign-in) and ${HTTP_OAUTH_LOOPBACK_REDIRECT_URI} on any port (CLI sign-in).`,
    );
  } else if (secretName === undefined) {
    lines.push(
      `No sign-in suggestion could be pre-filled: set headers or query templates and fields in ${input.out} before saving.`,
    );
  } else {
    lines.push(
      `The key is read from the project secret ${secretName} (a placeholder: rename it in ${input.out} if you like, and save the secret in project settings → Secrets).`,
    );
  }
  lines.push(
    `Review the operations in ${input.out}, then save it with \`scarn connections http save ${input.name} --file ${input.out}\`${imported.oauth ? ` and sign in with \`scarn connections connect ${input.name}\`` : ""}.`,
  );
  return lines;
}
