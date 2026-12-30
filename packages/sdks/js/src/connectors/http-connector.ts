/**
 * Catalog HTTP connectors (plan decision 15): a connector whose backend is
 * an `Http.api` REST API described by `HttpOperation`s, served as MCP by the
 * relay. Its `baseUrl` may use `{option}` templates like a remote server's
 * URL; each filled URL is the connection's `resource`.
 */
import type { HttpApiBackend } from "./backend";
import { httpOperationsProblems } from "./http-operations";
import { httpBaseUrlProblems } from "./http-urls";

type HttpConnectorMethod =
  | { readonly type: "oauth" }
  | { readonly type: "githubApp" }
  | {
      readonly type: "apiKey";
      readonly headers: Readonly<Record<string, string>>;
    };

/**
 * Problems specific to an `http-api` backend: every `auth` method must be
 * `apiKey` or `githubApp` (OAuth comes in phase 5; `connectorConfigProblems`
 * checks where `githubApp` may sign in), each filled base URL must be a public
 * `https` URL, and the operations must be valid without declaring a header
 * any method sets. `baseUrls` are the base URL under every option combination.
 */
export function httpApiBackendProblems(input: {
  readonly backend: Pick<HttpApiBackend, "baseUrl" | "operations">;
  readonly auth: Readonly<Record<string, HttpConnectorMethod>>;
  readonly baseUrls: readonly string[];
  /** The field the backend is written under, prefixing each problem. */
  readonly at?: string;
}): string[] {
  const at = input.at ?? "backend";
  const problems: string[] = [];
  const reservedHeaders = new Set<string>();
  for (const [id, method] of Object.entries(input.auth)) {
    if (method.type === "githubApp") {
      reservedHeaders.add("Authorization");
      continue;
    }
    if (method.type !== "apiKey") {
      problems.push(
        `auth.${id}: an http server signs in with apiKey only for now`,
      );
      continue;
    }
    for (const header of Object.keys(method.headers)) {
      reservedHeaders.add(header);
    }
  }
  for (const url of input.baseUrls) {
    for (const problem of httpBaseUrlProblems(url)) {
      problems.push(`${at}.baseUrl: ${problem}`);
    }
  }
  for (const problem of httpOperationsProblems(input.backend.operations, {
    reservedHeaders: [...reservedHeaders],
  })) {
    problems.push(`${at}.${problem}`);
  }
  return problems;
}
