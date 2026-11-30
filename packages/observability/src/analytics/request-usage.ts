import { AsyncLocalStorage } from "node:async_hooks";
import type { ApiEndpointTimedProperties } from "./events";

/**
 * Per-request resource usage that a host attaches to the request's
 * `api_endpoint_timed` event: database bytes read and queries sent.
 *
 * Usage is only known once the request and its background tasks have
 * settled, after the timing event is built. A host that measures usage runs
 * the request inside `scope.run` and calls `scope.report` once it has
 * settled; captures made with `withRequestUsage` inside the scope wait until
 * then. Outside any scope (hosts that measure nothing), captures run at once
 * with no usage.
 */
export type RequestUsage = Pick<
  ApiEndpointTimedProperties,
  "db_bytes" | "db_queries"
>;

type Capture = (usage: RequestUsage) => void;

type ScopeState = {
  pending: Capture[] | undefined;
};

export type RequestUsageScope = {
  run: <T>(fn: () => T) => T;
  report: (usage: RequestUsage) => void;
};

const storage = new AsyncLocalStorage<ScopeState>();

export const createRequestUsageScope = (): RequestUsageScope => {
  const state: ScopeState = { pending: [] };
  return {
    run: (fn) => storage.run(state, fn),
    report: (usage) => {
      const captures = state.pending ?? [];
      state.pending = undefined;
      for (const capture of captures) {
        capture(usage);
      }
    },
  };
};

/**
 * Runs `capture` with the current request's usage: once the host reports it,
 * or at once with no usage outside a scope or after the report.
 */
export const withRequestUsage = (capture: Capture): void => {
  const pending = storage.getStore()?.pending;
  if (pending) {
    pending.push(capture);
    return;
  }
  capture({});
};
