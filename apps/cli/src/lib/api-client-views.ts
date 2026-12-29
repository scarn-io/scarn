import type { AuthenticatedApi } from "./cli-api-client";

type ScarnClient = AuthenticatedApi["client"];

/**
 * Narrows the generated `ScarnClient` to a client view from
 * `@scarn/shared-core` (`RunReadClient`, `TaskActionClient`, ...). The views
 * take their response types from the generated client, so the narrowing is
 * checked: a view that asks for an operation, request or response the
 * client does not have fails to compile.
 */
export function clientView<TView>(client: ScarnClient & TView): TView {
  return client;
}
