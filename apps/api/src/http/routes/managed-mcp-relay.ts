import { Elysia } from "elysia";
import { relayManagedMcpCall } from "@scarn/core/connections/managed-mcp-connection/application/relay-managed-mcp-call";
import { MANAGED_RELAY_PATH } from "@scarn/core/connections/managed-mcp-connection/contracts/managed-launch-contracts";
import { resolveManagedMcpHostOverrides } from "@scarn/core/connections/managed-mcp-connection/infra/managed-mcp-host-overrides";
import type { GitHubAppCredentials } from "@scarn/core/integrations/github-ingest/application/resolve-github-access-token";
import type { AppContext } from "@scarn/core/lib/di";
import { getGitHubAppConfig } from "@scarn/identity";

export type ManagedMcpRelayRouteDeps = {
  /** The Scarn GitHub App's credentials, for App-served calls; null when it isn't configured. */
  getGitHubApp: () => GitHubAppCredentials | null;
  /**
   * Mints GitHub App installation tokens; `fetch` when absent. By default
   * it follows the test-only `SCARN_E2E_MCP_HOST_OVERRIDES`, like the
   * relay's other outbound calls, so an end-to-end test's fake GitHub mints
   * tokens too.
   */
  githubFetch?: typeof fetch | undefined;
};

const configuredGitHubApp = (): GitHubAppCredentials | null => {
  const github = getGitHubAppConfig();
  return github?.privateKey
    ? { appId: github.appId, privateKey: github.privateKey }
    : null;
};

let defaultGitHubFetch: { value: typeof fetch | undefined } | null = null;

const resolveDefaultGitHubFetch = (): typeof fetch | undefined => {
  defaultGitHubFetch ??= {
    value: resolveManagedMcpHostOverrides(process.env)?.fetchImpl,
  };
  return defaultGitHubFetch.value;
};

const defaultDeps = (): ManagedMcpRelayRouteDeps => ({
  getGitHubApp: configuredGitHubApp,
  githubFetch: resolveDefaultGitHubFetch(),
});

/**
 * The managed MCP relay a run's agent calls with its relay capability as the
 * bearer. No session auth: the capability is the only credential. Bodies
 * are raw MCP traffic streamed both ways, so Elysia doesn't parse them and
 * the route is left out of the OpenAPI document. `GET` is answered with 405
 * like any other method the relay doesn't serve.
 */
export const createManagedMcpRelayRoutes = (
  appContext: AppContext,
  deps?: ManagedMcpRelayRouteDeps,
) => {
  const relay = ({
    params,
    request,
  }: {
    params: { launchConnectionId: string };
    request: Request;
  }) => {
    const { getGitHubApp, githubFetch } = deps ?? defaultDeps();
    return relayManagedMcpCall(
      { launchConnectionId: params.launchConnectionId, request },
      {
        managedLaunchRepo: appContext.managedLaunchRepo,
        managedConnectionRepo: appContext.managedConnectionRepo,
        managedOAuthGrantRepo: appContext.managedOAuthGrantRepo,
        managedConnectionEventRepo: appContext.managedConnectionEventRepo,
        managedGrantCrypto: appContext.managedGrantCrypto,
        managedOAuthProviders: appContext.managedOAuthProviders,
        managedOAuthClientRegistry: appContext.managedOAuthClientRegistry,
        managedMcpPassthrough: appContext.managedMcpPassthrough,
        managedHttpMcpAdapter: appContext.managedHttpMcpAdapter,
        managedKeySecrets: appContext.managedKeySecrets,
        managedAccessTokenCache: appContext.managedAccessTokenCache,
        projectIntegrationRepo: appContext.projectIntegrationRepo,
        githubApp: getGitHubApp(),
        githubAppTokenCache: appContext.githubAppTokenCache,
        githubFetch,
        runAfterResponse: appContext.runAfterResponse,
        timeProvider: appContext.timeProvider,
      },
    );
  };
  return new Elysia().all(
    `${MANAGED_RELAY_PATH}/:launchConnectionId`,
    { parse: "none", detail: { hide: true } },
    relay,
  );
};
