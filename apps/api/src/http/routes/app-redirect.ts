import type { AppContext } from "@scarn/core/lib/di";
import { safeReturnToPath } from "./install-state";

/**
 * Browser-facing redirects land on the app (`APP_URL`), which may be a
 * different origin from the API serving the request. Without `APP_URL` the
 * app and API share an origin, so the request's own URL is the base.
 */
export const appOrigin = (appContext: AppContext, request: Request): string =>
  new URL(appContext.appUrl ?? request.url).origin;

/** An app URL for `path` (which may carry a query string) plus `params`. */
export const appRedirectUrl = (
  appContext: AppContext,
  request: Request,
  path: string,
  params: Record<string, string> = {},
): URL => {
  const url = new URL(path, appOrigin(appContext, request));
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url;
};

/** A callback receipt with a local, query-free return path and public outcome codes only. */
export const connectionCompletionUrl = (
  appContext: AppContext,
  request: Request,
  input: {
    service: string;
    status: "ok" | "error" | "pending";
    backTo?: string;
    reason?: "cancelled" | "no_repositories";
  },
): URL => {
  const safe = input.backTo ? safeReturnToPath(input.backTo) : null;
  const back = new URL(safe ?? "/dashboard", appOrigin(appContext, request));
  if (!/^\/(?:[^/]+\/[^/]+\/)?settings\/connections$/.test(back.pathname)) {
    back.pathname = "/dashboard";
  }
  back.search = "";
  back.hash = "";
  if (back.pathname !== "/dashboard") {
    back.searchParams.set("service", input.service);
  }
  return appRedirectUrl(appContext, request, "/connected", {
    service: input.service,
    status: input.status,
    backTo: `${back.pathname}${back.search}`,
    ...(input.reason ? { reason: input.reason } : {}),
  });
};
