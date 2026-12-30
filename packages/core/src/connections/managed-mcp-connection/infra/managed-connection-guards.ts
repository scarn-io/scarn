import { managedConnectionDiscoveryKey } from "../contracts/managed-connection-discovery";
import type {
  ManagedHttpConnectionServer,
  ManagedMcpConnectionServer,
} from "../domain/managed-connection-server";
import { GuardedFetch, type GuardedFetchOptions } from "./guarded-fetch";

/**
 * The part of a connection's server its outbound guard is built from. An
 * HTTP server's guard reaches only its `baseUrl`'s origin (`resource`). An
 * HTTP connection's OAuth calls get their own guard (`oauth_endpoints`),
 * reaching only its authorization, token and revocation origins, so the
 * API calls never reach those.
 */
export type ManagedConnectionGuardTarget =
  | Pick<
      ManagedMcpConnectionServer,
      "kind" | "resource" | "issuerOrigin" | "discovery"
    >
  | Pick<ManagedHttpConnectionServer, "kind" | "resource">
  | { kind: "oauth_endpoints"; endpoints: readonly string[] };

const guardOriginsOf = (server: ManagedConnectionGuardTarget): string[] => {
  switch (server.kind) {
    case "oauth_endpoints":
      return [...server.endpoints];
    case "http":
      return [server.resource];
    default:
      return [
        server.resource,
        server.issuerOrigin,
        ...(server.discovery?.endpointOrigins ?? []),
      ];
  }
};

const guardKeyOf = (server: ManagedConnectionGuardTarget): string => {
  switch (server.kind) {
    case "oauth_endpoints":
      return [
        "oauth_endpoints",
        ...[
          ...new Set(server.endpoints.map((url) => new URL(url).origin)),
        ].sort(),
      ].join("|");
    case "http":
      return ["http", server.resource].join("|");
    default:
      return [
        server.resource,
        server.issuerOrigin,
        managedConnectionDiscoveryKey(server.discovery),
      ].join("|");
  }
};

export type ManagedConnectionGuardsOptions = {
  /** Test-only: loopback origins every connection's guard may reach over HTTP. */
  loopbackOrigins?: readonly string[];
  /** Overrides the guard's outbound timeout for `request`. */
  timeoutMs?: number;
  /**
   * Test-only: how every guard resolves hosts and sends requests, so a test
   * can stand in for a provider's real hostname. The origin allow list and
   * the public-address check still apply to the addresses this resolves.
   */
  transport?: Pick<GuardedFetchOptions, "resolveHost" | "fetchImpl">;
};

/**
 * A guard that reaches only `server`'s MCP origin, issuer origin and the
 * `endpointOrigins` its discovery overrides list (an HTTP server's: only its
 * base URL's origin; an OAuth endpoints target's: only those endpoints'
 * origins). Those of them listed in the
 * test-only `loopbackOrigins` are reached as loopback origins over HTTP; any
 * other loopback origin stays unreachable.
 */
export function managedConnectionGuardedFetch(
  server: ManagedConnectionGuardTarget,
  loopbackOrigins: readonly string[],
  timeoutMs?: number,
  transport: ManagedConnectionGuardsOptions["transport"] = {},
): GuardedFetch {
  const origins = new Set(
    guardOriginsOf(server).map((url) => new URL(url).origin),
  );
  const loopback = new Set(
    loopbackOrigins.map((origin) => new URL(origin).origin),
  );
  return new GuardedFetch({
    allowedOrigins: [...origins].filter((origin) => !loopback.has(origin)),
    loopbackOrigins: [...origins].filter((origin) => loopback.has(origin)),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...transport,
  });
}

/**
 * Hands out one {@link GuardedFetch} per connection server (decision 12),
 * cached by its resource, issuer origin and discovery overrides. The OAuth
 * provider, the relay passthrough and the tool lister all take a
 * connection's guard from here, so every outbound call made for a connection
 * can reach only that connection's MCP origin, issuer origin and override
 * endpoint origins.
 */
export class ManagedConnectionGuards {
  private readonly loopbackOrigins: readonly string[];
  private readonly timeoutMs: number | undefined;
  private readonly transport: ManagedConnectionGuardsOptions["transport"];
  private readonly guards = new Map<string, GuardedFetch>();

  constructor(options: ManagedConnectionGuardsOptions = {}) {
    this.loopbackOrigins = (options.loopbackOrigins ?? []).map(
      (origin) => new URL(origin).origin,
    );
    this.timeoutMs = options.timeoutMs;
    this.transport = options.transport;
  }

  /**
   * Whether a guard may be built for `url`'s origin: HTTPS without
   * credentials, or one of the test-only loopback origins.
   */
  reaches(url: string): boolean {
    const parsed = URL.parse(url);
    if (parsed === null || parsed.username !== "" || parsed.password !== "") {
      return false;
    }
    return (
      parsed.protocol === "https:" ||
      this.loopbackOrigins.includes(parsed.origin)
    );
  }

  /** A guard for `server` that isn't cached, for servers no connection uses yet. */
  uncached(server: ManagedConnectionGuardTarget): GuardedFetch {
    return managedConnectionGuardedFetch(
      server,
      this.loopbackOrigins,
      this.timeoutMs,
      this.transport,
    );
  }

  for(server: ManagedConnectionGuardTarget): GuardedFetch {
    const key = guardKeyOf(server);
    const cached = this.guards.get(key);
    if (cached) {
      return cached;
    }
    const guard = managedConnectionGuardedFetch(
      server,
      this.loopbackOrigins,
      this.timeoutMs,
      this.transport,
    );
    this.guards.set(key, guard);
    return guard;
  }
}
