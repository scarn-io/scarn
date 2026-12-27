import { isDeepStrictEqual } from "node:util";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ManagedMcpConnectionServer } from "../domain/managed-connection-server";
import {
  MANAGED_REFRESH_SKEW_MS,
  type ManagedAccessToken,
} from "./acquire-managed-access-token";

/** How many connections' tokens one process keeps at most. */
export const MANAGED_ACCESS_TOKEN_CACHE_MAX_ENTRIES = 1_000;

/** The authority a cached token is looked up under: the connection row admission just read. */
export type ManagedAccessTokenCacheKey = {
  projectId: UuidV7;
  connectionId: UuidV7;
  generation: number;
  servingGrantId: UuidV7 | null;
  server: ManagedMcpConnectionServer;
};

const entryKey = (projectId: UuidV7, connectionId: UuidV7) =>
  `${projectId}:${connectionId}`;

const servesKey = (
  token: ManagedAccessToken,
  key: ManagedAccessTokenCacheKey,
): boolean =>
  token.generation === key.generation &&
  token.grantId === key.servingGrantId &&
  isDeepStrictEqual(token.server, key.server);

const usableAt = (token: ManagedAccessToken, now: Date): boolean =>
  token.accessExpiresAt.getTime() - now.getTime() > MANAGED_REFRESH_SKEW_MS &&
  now.getTime() < token.reconnectBy.getTime();

/**
 * Per-process memory cache of decrypted access tokens for the relay, one
 * entry per connection, the least recently used dropped past `maxEntries`.
 *
 * A token is served only for the generation, serving grant and server it was
 * acquired under, only while it expires more than `MANAGED_REFRESH_SKEW_MS`
 * from now (so it never serves a token the database path would refresh), and
 * only before its grant's `reconnectBy`. A token expiring sooner than the one
 * held never replaces it, so a slow caller can't put back a token another
 * caller saw rejected and refreshed. It doesn't check authority: callers look
 * it up with the connection row they just admitted. Holds no refresh token.
 */
export class ManagedAccessTokenCache {
  private readonly entries = new Map<string, ManagedAccessToken>();

  constructor(
    private readonly maxEntries: number = MANAGED_ACCESS_TOKEN_CACHE_MAX_ENTRIES,
  ) {}

  get(key: ManagedAccessTokenCacheKey, now: Date): ManagedAccessToken | null {
    const id = entryKey(key.projectId, key.connectionId);
    const token = this.entries.get(id);
    if (!token) {
      return null;
    }
    this.entries.delete(id);
    if (!servesKey(token, key) || !usableAt(token, now)) {
      return null;
    }
    this.entries.set(id, token);
    return token;
  }

  /** Keeps `token` only if it was acquired under `key`'s authority. */
  set(key: ManagedAccessTokenCacheKey, token: ManagedAccessToken): void {
    if (!servesKey(token, key)) {
      return;
    }
    const id = entryKey(key.projectId, key.connectionId);
    const held = this.entries.get(id);
    if (
      held &&
      servesKey(held, key) &&
      held.accessExpiresAt.getTime() > token.accessExpiresAt.getTime()
    ) {
      return;
    }
    this.entries.delete(id);
    this.entries.set(id, token);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  /** Drops the connection's entry if it still holds `rejectedAccessToken`. */
  evictRejected(
    key: Pick<ManagedAccessTokenCacheKey, "projectId" | "connectionId">,
    rejectedAccessToken: string,
  ): void {
    const id = entryKey(key.projectId, key.connectionId);
    if (this.entries.get(id)?.accessToken === rejectedAccessToken) {
      this.entries.delete(id);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
