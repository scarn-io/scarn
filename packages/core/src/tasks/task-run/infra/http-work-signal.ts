import type { Logger } from "@scarn/observability/logging";
import type {
  WorkSignal,
  WorkSignalConnectionConfig,
} from "../application/work-signal";

const DEFAULT_NOTIFY_TIMEOUT_MS = 1000;
const DEFAULT_NOTIFY_ATTEMPTS = 2;

type AttemptOutcome =
  | { ok: true; durationMs: number; notified: number | null }
  | {
      ok: false;
      durationMs: number;
      retryable: boolean;
      status?: number;
      err?: unknown;
    };

/**
 * Notifies the work-signal Worker (`apps/work-signal`) over HTTP. Each attempt
 * is bounded by a timeout; a timeout, network error or 5xx is retried, up to
 * `attempts` in total. A 4xx (a wrong secret) is not. Every failure is logged
 * with how long each attempt took, and swallowed so callers never fail.
 */
export class HttpWorkSignal implements WorkSignal {
  private readonly baseUrl: string;
  private readonly notifySecret: string;
  private readonly logger: Logger;
  private readonly timeoutMs: number;
  private readonly attempts: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: {
    url: string;
    notifySecret: string;
    logger: Logger;
    timeoutMs?: number;
    attempts?: number;
    fetch?: typeof fetch;
  }) {
    this.baseUrl = options.url.replace(/\/+$/, "");
    this.notifySecret = options.notifySecret;
    this.logger = options.logger;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_NOTIFY_TIMEOUT_MS;
    this.attempts = Math.max(1, options.attempts ?? DEFAULT_NOTIFY_ATTEMPTS);
    this.fetchImpl = options.fetch ?? fetch;
  }

  public async notify(projectId: string): Promise<void> {
    const durationsMs: number[] = [];
    let last: AttemptOutcome | undefined;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      last = await this.attempt(projectId);
      durationsMs.push(last.durationMs);
      if (last.ok || !last.retryable) break;
    }
    if (!last) return;

    const context = {
      projectId,
      workSignalHost: new URL(this.baseUrl).host,
      attempts: durationsMs.length,
      durationsMs,
      timeoutMs: this.timeoutMs,
    };
    if (last.ok) {
      if (durationsMs.length > 1) {
        this.logger.info(
          { ...context, notified: last.notified },
          "work-signal notify succeeded after retry",
        );
      }
      return;
    }
    this.logger.warn(
      { ...context, status: last.status, err: last.err },
      "work-signal notify failed",
    );
  }

  private async attempt(projectId: string): Promise<AttemptOutcome> {
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);
    try {
      const response = await this.fetchImpl(
        `${this.baseUrl}/projects/${encodeURIComponent(projectId)}/notify`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.notifySecret}` },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        return {
          ok: false,
          durationMs: elapsed(),
          retryable: response.status >= 500,
          status: response.status,
        };
      }
      const body = (await response.json().catch(() => null)) as {
        notified?: unknown;
      } | null;
      return {
        ok: true,
        durationMs: elapsed(),
        notified: typeof body?.notified === "number" ? body.notified : null,
      };
    } catch (error) {
      return { ok: false, durationMs: elapsed(), retryable: true, err: error };
    }
  }
}

export class NoopWorkSignal implements WorkSignal {
  public notify(): Promise<void> {
    return Promise.resolve();
  }
}

/** `HttpWorkSignal` when `WORK_SIGNAL_URL` and the notify secret are set; otherwise a no-op. */
export const createWorkSignalFromEnv = (logger: Logger): WorkSignal => {
  const url = process.env["WORK_SIGNAL_URL"];
  const notifySecret = process.env["WORK_SIGNAL_NOTIFY_SECRET"];
  return url && notifySecret
    ? new HttpWorkSignal({ url, notifySecret, logger })
    : new NoopWorkSignal();
};

/** Null unless both `WORK_SIGNAL_URL` and `WORK_SIGNAL_TOKEN_SECRET` are set. */
export const resolveWorkSignalConnectionFromEnv =
  (): WorkSignalConnectionConfig | null => {
    const url = process.env["WORK_SIGNAL_URL"];
    const tokenSecret = process.env["WORK_SIGNAL_TOKEN_SECRET"];
    return url && tokenSecret
      ? { url: url.replace(/\/+$/, ""), tokenSecret }
      : null;
  };
