import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError } from "@scarn/core/lib/errors";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { mcpConnectionServerOf } from "../domain/managed-connection-server";
import {
  acquireManagedAccessToken,
  forceRefreshManagedAccessToken,
  type AcquireManagedAccessTokenDeps,
  type ManagedAccessToken,
} from "./acquire-managed-access-token";
import type {
  ManagedAccessTokenCache,
  ManagedAccessTokenCacheKey,
} from "./managed-access-token-cache";

/** How long a relayed call waits out another caller's refresh (decision 14). */
export const MANAGED_RELAY_REFRESH_BUSY_WAIT_MS = 2_000;

const REFRESH_BUSY_POLL_MS = 200;

export type RelayAccessTokenDeps = AcquireManagedAccessTokenDeps & {
  managedAccessTokenCache: ManagedAccessTokenCache;
  refreshBusyWaitMs?: number;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Step 3: retries while another caller holds the refresh claim, up to the busy wait. */
const waitingOutRefresh = async (
  acquire: () => Promise<ManagedAccessToken>,
  deps: RelayAccessTokenDeps,
): Promise<ManagedAccessToken> => {
  const giveUpAt =
    Date.now() + (deps.refreshBusyWaitMs ?? MANAGED_RELAY_REFRESH_BUSY_WAIT_MS);
  for (;;) {
    try {
      return await acquire();
    } catch (error) {
      const remaining = giveUpAt - Date.now();
      const busy =
        error instanceof CoreError &&
        error.code === "MANAGED_CONNECTION_REFRESH_BUSY";
      if (!busy || remaining <= 0) {
        throw error;
      }
      await sleep(Math.min(REFRESH_BUSY_POLL_MS, remaining));
    }
  }
};

const cacheKeyOf = (
  connection: ManagedConnectionEntity,
): ManagedAccessTokenCacheKey => ({
  projectId: connection.projectId,
  connectionId: connection.id,
  generation: connection.generation,
  servingGrantId: connection.servingGrantId,
  server: mcpConnectionServerOf(connection.server),
});

const targetOf = (
  key: ManagedAccessTokenCacheKey,
): { projectId: UuidV7; connectionId: UuidV7 } => ({
  projectId: key.projectId,
  connectionId: key.connectionId,
});

/**
 * Step 3 of the relay: the access token for `connection` as admission just
 * read it, from the cache when it holds one acquired under the same
 * generation, serving grant and server, else through the database (and
 * cached).
 */
export const admittedAccessToken = async (
  connection: ManagedConnectionEntity,
  deps: RelayAccessTokenDeps,
): Promise<ManagedAccessToken> => {
  const key = cacheKeyOf(connection);
  const cached = deps.managedAccessTokenCache.get(key, deps.timeProvider.now());
  if (cached) {
    return cached;
  }
  const token = await waitingOutRefresh(
    () => acquireManagedAccessToken(targetOf(key), deps),
    deps,
  );
  deps.managedAccessTokenCache.set(key, token);
  return token;
};

/** As {@link admittedAccessToken} after the provider rejected `rejected`: drops it and force-refreshes. */
export const refreshedAccessToken = async (
  connection: ManagedConnectionEntity,
  rejected: ManagedAccessToken,
  deps: RelayAccessTokenDeps,
): Promise<ManagedAccessToken> => {
  const key = cacheKeyOf(connection);
  deps.managedAccessTokenCache.evictRejected(key, rejected.accessToken);
  const refreshed = await waitingOutRefresh(
    () =>
      forceRefreshManagedAccessToken(
        { ...targetOf(key), rejectedAccessToken: rejected.accessToken },
        deps,
      ),
    deps,
  );
  deps.managedAccessTokenCache.set(key, refreshed);
  return refreshed;
};
