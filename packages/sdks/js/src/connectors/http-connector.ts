/**
 * Catalog HTTP connectors (plan decision 15): a connector whose server is a
 * REST API described by `HttpOperation`s, served as MCP by the relay. Its
 * `baseUrl` may use `{option}` templates like a remote server's URL; each
 * filled URL is the connection's `resource`.
 */
import { httpOperationsProblems, type HttpOperation } from "./http-operations";
import { httpBaseUrlProblems } from "./http-urls";

/** The `http` connector server: a base URL (may use `{option}` templates) and its operations. */
export type HttpConnectorServer = {
  readonly type: "http";
  readonly baseUrl: string;
  readonly operations: readonly HttpOperation[];
};

type HttpConnectorMethod =
  | { readonly type: "oauth" | "none" }
  | {
      readonly type: "apiKey";
      readonly headers: Readonly<Record<string, string>>;
    };

/**
 * Problems specific to an `http` server: every method must be `apiKey`
 * (OAuth comes in phase 5), each filled base URL must be a public `https`
 * URL, and the operations must be valid without declaring a header any
 * method sets. `baseUrls` are the base URL under every option combination.
 */
export function httpConnectorServerProblems(input: {
  readonly server: HttpConnectorServer;
  readonly methods: Readonly<Record<string, HttpConnectorMethod>>;
  readonly baseUrls: readonly string[];
}): string[] {
  const problems: string[] = [];
  const reservedHeaders = new Set<string>();
  for (const [id, method] of Object.entries(input.methods)) {
    if (method.type !== "apiKey") {
      problems.push(
        `methods.${id}: an http server signs in with apiKey only for now`,
      );
      continue;
    }
    for (const header of Object.keys(method.headers)) {
      reservedHeaders.add(header);
    }
  }
  for (const url of input.baseUrls) {
    for (const problem of httpBaseUrlProblems(url)) {
      problems.push(`server.baseUrl: ${problem}`);
    }
  }
  for (const problem of httpOperationsProblems(input.server.operations, {
    reservedHeaders: [...reservedHeaders],
  })) {
    problems.push(`server.${problem}`);
  }
  return problems;
}
