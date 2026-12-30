import type { InstallationToken } from "@scarn/core/integrations/github-installation/infra/mint-installation-token";

/** A cached token is dropped this long before GitHub says it expires (ADR 0043, decision 7). */
export const GITHUB_APP_TOKEN_REUSE_MARGIN_MS = 5 * 60 * 1000;

/** How many narrowed tokens one process keeps at most. */
export const GITHUB_APP_TOKEN_CACHE_MAX_ENTRIES = 1_000;

/** What a narrowed installation token is minted for: one installation, one repo, one permission. */
export type GitHubAppTokenCacheKey = {
  installationId: string;
  repoId: number;
  permission: Readonly<Record<string, "read" | "write">>;
};

const entryKey = (key: GitHubAppTokenCacheKey): string =>
  [
    key.installationId,
    String(key.repoId),
    ...Object.entries(key.permission)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, level]) => `${name}:${level}`),
  ].join("|");

/**
 * Per-process memory cache of the relay's narrowed GitHub App installation
 * tokens, one per (installation, repo, permission), the least recently used
 * dropped past `maxEntries`. A token is served until
 * {@link GITHUB_APP_TOKEN_REUSE_MARGIN_MS} before it expires. It doesn't
 * check coverage: callers look it up only after finding the project's
 * integration covering the repo.
 */
export class GitHubAppTokenCache {
  private readonly entries = new Map<string, InstallationToken>();

  constructor(
    private readonly maxEntries: number = GITHUB_APP_TOKEN_CACHE_MAX_ENTRIES,
  ) {}

  get(key: GitHubAppTokenCacheKey, now: Date): InstallationToken | null {
    const id = entryKey(key);
    const token = this.entries.get(id);
    if (!token) {
      return null;
    }
    this.entries.delete(id);
    if (
      token.expiresAt.getTime() - now.getTime() <=
      GITHUB_APP_TOKEN_REUSE_MARGIN_MS
    ) {
      return null;
    }
    this.entries.set(id, token);
    return token;
  }

  set(key: GitHubAppTokenCacheKey, token: InstallationToken): void {
    const id = entryKey(key);
    const held = this.entries.get(id);
    if (held && held.expiresAt.getTime() > token.expiresAt.getTime()) {
      return;
    }
    this.entries.delete(id);
    this.entries.set(id, token);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** Drops `token` if it is still the one held for `key`, after GitHub refused it. */
  evict(key: GitHubAppTokenCacheKey, token: string): void {
    const id = entryKey(key);
    if (this.entries.get(id)?.token === token) {
      this.entries.delete(id);
    }
  }
}
