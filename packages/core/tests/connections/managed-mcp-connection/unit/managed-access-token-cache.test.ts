import { describe, expect, test } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  MANAGED_REFRESH_SKEW_MS,
  type ManagedAccessToken,
} from "@/connections/managed-mcp-connection/application/acquire-managed-access-token";
import {
  ManagedAccessTokenCache,
  type ManagedAccessTokenCacheKey,
} from "@/connections/managed-mcp-connection/application/managed-access-token-cache";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";

const { server } = managedConnectionDefinitionFromPreset("notion");
const NOW = new Date("2026-11-30T10:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);

const keyFor = (
  overrides: Partial<ManagedAccessTokenCacheKey> = {},
): ManagedAccessTokenCacheKey => ({
  projectId: createUuidV7(),
  connectionId: createUuidV7(),
  generation: 2,
  servingGrantId: createUuidV7(),
  server,
  ...overrides,
});

const tokenFor = (
  key: ManagedAccessTokenCacheKey,
  overrides: Partial<ManagedAccessToken> = {},
): ManagedAccessToken => ({
  accessToken: `token-${crypto.randomUUID()}`,
  generation: key.generation,
  grantId: key.servingGrantId as UuidV7,
  server: key.server,
  accessExpiresAt: at(HOUR_MS),
  reconnectBy: at(30 * DAY_MS),
  refreshable: true,
  ...overrides,
});

const cached = () => {
  const cache = new ManagedAccessTokenCache();
  const key = keyFor();
  const token = tokenFor(key);
  cache.set(key, token);
  return { cache, key, token };
};

describe("ManagedAccessTokenCache", () => {
  test("serves the token acquired under the same authority", () => {
    const { cache, key, token } = cached();

    expect(cache.get(key, NOW)).toEqual(token);
    expect(cache.get({ ...key, server: { ...server } }, NOW)).toEqual(token);
  });

  test("misses on another generation, serving grant, server, project or connection", () => {
    const { cache, key } = cached();

    expect(cache.get({ ...key, generation: key.generation + 1 }, NOW)).toBe(
      null,
    );
    expect(cache.get({ ...key, servingGrantId: createUuidV7() }, NOW)).toBe(
      null,
    );
    expect(cache.get({ ...key, servingGrantId: null }, NOW)).toBe(null);
    expect(
      cache.get(
        { ...key, server: { ...server, resource: "https://other.test/mcp" } },
        NOW,
      ),
    ).toBe(null);
    expect(cache.get({ ...key, projectId: createUuidV7() }, NOW)).toBe(null);
    expect(cache.get({ ...key, connectionId: createUuidV7() }, NOW)).toBe(null);
  });

  test("an authority mismatch drops the entry", () => {
    const { cache, key } = cached();

    expect(cache.get({ ...key, generation: key.generation + 1 }, NOW)).toBe(
      null,
    );

    expect(cache.get(key, NOW)).toBe(null);
    expect(cache.size).toBe(0);
  });

  test("misses once the token expires within the refresh skew", () => {
    const { cache, key, token } = cached();
    const edge = token.accessExpiresAt.getTime() - MANAGED_REFRESH_SKEW_MS;

    expect(cache.get(key, new Date(edge - 1))).toEqual(token);
    expect(cache.get(key, new Date(edge))).toBe(null);
    expect(cache.size).toBe(0);
  });

  test("misses once the grant's reconnect-by has passed", () => {
    const cache = new ManagedAccessTokenCache();
    const key = keyFor();
    const token = tokenFor(key, {
      accessExpiresAt: at(DAY_MS),
      reconnectBy: at(HOUR_MS),
    });
    cache.set(key, token);

    expect(cache.get(key, at(HOUR_MS - 1))).toEqual(token);
    expect(cache.get(key, at(HOUR_MS))).toBe(null);
  });

  test("doesn't keep a token acquired under another authority", () => {
    const cache = new ManagedAccessTokenCache();
    const key = keyFor();
    cache.set(key, tokenFor({ ...key, generation: key.generation + 1 }));
    cache.set(key, tokenFor({ ...key, servingGrantId: createUuidV7() }));

    expect(cache.size).toBe(0);
  });

  test("a token expiring sooner doesn't replace the one held", () => {
    const { cache, key, token } = cached();
    cache.set(key, tokenFor(key, { accessExpiresAt: at(HOUR_MS / 2) }));

    expect(cache.get(key, NOW)).toEqual(token);

    const later = tokenFor(key, { accessExpiresAt: at(2 * HOUR_MS) });
    cache.set(key, later);
    expect(cache.get(key, NOW)).toEqual(later);
  });

  test("evicting a rejected token drops it, but not a newer one", () => {
    const { cache, key, token } = cached();

    cache.evictRejected(key, "some-other-token");
    expect(cache.get(key, NOW)).toEqual(token);

    cache.evictRejected(key, token.accessToken);
    expect(cache.get(key, NOW)).toBe(null);
    expect(cache.size).toBe(0);
  });

  test("keeps at most maxEntries, dropping the least recently used", () => {
    const cache = new ManagedAccessTokenCache(2);
    const first = keyFor();
    const second = keyFor();
    const third = keyFor();
    cache.set(first, tokenFor(first));
    cache.set(second, tokenFor(second));
    cache.get(first, NOW);
    cache.set(third, tokenFor(third));

    expect(cache.size).toBe(2);
    expect(cache.get(second, NOW)).toBe(null);
    expect(cache.get(first, NOW)).not.toBe(null);
    expect(cache.get(third, NOW)).not.toBe(null);
  });
});
