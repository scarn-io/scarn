import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type {
  ConnectedMachinesRead,
  WorkSignalPresence,
} from "../application/work-signal";

export const PRESENCE_CACHE_TTL_MS = 5_000;
const MAX_CACHED_PROJECTS = 1_000;

type Entry = { readAt: number; read: Promise<ConnectedMachinesRead> };

/**
 * Caches each project's connected-machines read in this process for
 * `ttlMs`, so the web polling setup status every few seconds asks the
 * work-signal DO at most once per project per TTL. Concurrent reads share one
 * request. `unavailable` is cached too, so a failing DO isn't retried on
 * every poll. Only the DO read is cached; the database half of presence is
 * read fresh each time.
 */
export class CachedWorkSignalPresence implements WorkSignalPresence {
  private readonly entries = new Map<string, Entry>();
  private readonly ttlMs: number;

  public constructor(
    private readonly inner: WorkSignalPresence,
    private readonly timeProvider: TimeProvider,
    options?: { ttlMs?: number },
  ) {
    this.ttlMs = options?.ttlMs ?? PRESENCE_CACHE_TTL_MS;
  }

  public readConnectedMachines(
    projectId: string,
  ): Promise<ConnectedMachinesRead> {
    const now = this.timeProvider.now().getTime();
    const cached = this.entries.get(projectId);
    if (cached && now - cached.readAt < this.ttlMs) {
      return cached.read;
    }
    this.evictExpired(now);
    const read = this.inner.readConnectedMachines(projectId);
    this.entries.set(projectId, { readAt: now, read });
    return read;
  }

  private evictExpired(now: number): void {
    if (this.entries.size < MAX_CACHED_PROJECTS) return;
    for (const [projectId, entry] of this.entries) {
      if (now - entry.readAt >= this.ttlMs) this.entries.delete(projectId);
    }
    if (this.entries.size >= MAX_CACHED_PROJECTS) this.entries.clear();
  }
}
