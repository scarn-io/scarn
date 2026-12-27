import type {
  OpenApiSpecFetcher,
  OpenApiSpecFetchOutcome,
} from "../application/fetch-openapi-spec";
import {
  GuardedFetch,
  OutboundRequestError,
  type GuardedFetchOptions,
} from "./guarded-fetch";

export const OPENAPI_SPEC_MAX_BYTES = 5 * 1024 * 1024;
export const OPENAPI_SPEC_TIMEOUT_MS = 15_000;

export type GuardedOpenApiSpecFetcherOptions = {
  maxBytes?: number;
  timeoutMs?: number;
  /** Test-only: loopback origins that may be fetched over HTTP. */
  loopbackOrigins?: readonly string[];
  /** Test-only: how hosts are resolved and requests sent. */
  transport?: Pick<GuardedFetchOptions, "resolveHost" | "fetchImpl">;
};

/**
 * Fetches a spec through a {@link GuardedFetch} that reaches only the URL's
 * own origin: public addresses only, no redirects, a size cap and a timeout.
 */
export class GuardedOpenApiSpecFetcher implements OpenApiSpecFetcher {
  readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly loopbackOrigins: ReadonlySet<string>;
  private readonly transport: GuardedOpenApiSpecFetcherOptions["transport"];

  constructor(options: GuardedOpenApiSpecFetcherOptions = {}) {
    this.maxBytes = options.maxBytes ?? OPENAPI_SPEC_MAX_BYTES;
    this.timeoutMs = options.timeoutMs ?? OPENAPI_SPEC_TIMEOUT_MS;
    this.loopbackOrigins = new Set(
      (options.loopbackOrigins ?? []).map((origin) => new URL(origin).origin),
    );
    this.transport = options.transport;
  }

  async fetch(url: string): Promise<OpenApiSpecFetchOutcome> {
    const origin = new URL(url).origin;
    const loopback = this.loopbackOrigins.has(origin);
    if (!loopback && !origin.startsWith("https://")) {
      return { ok: false, failure: "blocked" };
    }
    const guard = new GuardedFetch({
      allowedOrigins: loopback ? [] : [origin],
      loopbackOrigins: loopback ? [origin] : [],
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxBytes,
      ...this.transport,
    });
    try {
      const response = await guard.request(url, {
        method: "GET",
        headers: {
          accept: "application/json, application/yaml, text/yaml, */*",
        },
      });
      if (response.status < 200 || response.status >= 300) {
        await response.discard();
        return { ok: false, failure: "status", status: response.status };
      }
      return { ok: true, text: await response.text() };
    } catch (error) {
      if (error instanceof OutboundRequestError) {
        return { ok: false, failure: error.failure };
      }
      throw error;
    }
  }
}
