import type { GuardedFetchOptions } from "./guarded-fetch";
import { systemHostResolver } from "./guarded-fetch";

/**
 * Test-only: the env variable that sends a connection's outbound calls for
 * given hostnames to local fakes, as `host=origin` pairs separated by commas
 * (`mcp.us5.datadoghq.com=http://127.0.0.1:4567/us5`). The end-to-end tests set
 * it on the server under test so a key connection's relay calls reach a fake
 * provider at its real URL.
 */
export const MANAGED_MCP_HOST_OVERRIDES_FLAG = "SCARN_E2E_MCP_HOST_OVERRIDES";

/** The public address an overridden host is said to resolve to. */
const OVERRIDDEN_HOST_ADDRESS = "93.184.215.14";

const parseOverrides = (raw: string): Map<string, URL> => {
  const overrides = new Map<string, URL>();
  for (const pair of raw.split(",")) {
    const trimmed = pair.trim();
    if (trimmed === "") continue;
    const separator = trimmed.indexOf("=");
    const host = trimmed.slice(0, separator).trim().toLowerCase();
    const target = URL.parse(trimmed.slice(separator + 1).trim());
    if (separator <= 0 || target === null) {
      throw new Error(
        `${MANAGED_MCP_HOST_OVERRIDES_FLAG}: "${trimmed}" is not host=origin`,
      );
    }
    overrides.set(host, target);
  }
  return overrides;
};

/**
 * The connection guards' transport for {@link MANAGED_MCP_HOST_OVERRIDES_FLAG},
 * or undefined when it isn't set. Each overridden host resolves to one public
 * address, so the guards' origin allow list and address check still pass on
 * the real URL, and its requests are sent to the override, its path prefixed
 * to the request's path and query. Other hosts resolve and fetch as usual.
 *
 * It is never on in production: a process with `NODE_ENV` or `VERCEL_ENV`
 * set to `production` throws at startup when the variable is set.
 */
export const resolveManagedMcpHostOverrides = (
  env: Readonly<Record<string, string | undefined>>,
): Pick<GuardedFetchOptions, "resolveHost" | "fetchImpl"> | undefined => {
  const raw = env[MANAGED_MCP_HOST_OVERRIDES_FLAG]?.trim();
  if (raw === undefined || raw === "") return undefined;
  if (env["NODE_ENV"] === "production" || env["VERCEL_ENV"] === "production") {
    throw new Error(
      `${MANAGED_MCP_HOST_OVERRIDES_FLAG} is test-only and can't be set in production`,
    );
  }
  const overrides = parseOverrides(raw);
  return {
    resolveHost: async (hostname) =>
      overrides.has(hostname.toLowerCase())
        ? [OVERRIDDEN_HOST_ADDRESS]
        : await systemHostResolver(hostname),
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const target = overrides.get(url.hostname.toLowerCase());
      if (target === undefined) return await fetch(input, init);
      const base = target.pathname.replace(/\/+$/u, "");
      const rewritten = new URL(
        `${base}${url.pathname}${url.search}`,
        target.origin,
      );
      return await fetch(rewritten, init);
    }) as typeof fetch,
  };
};
