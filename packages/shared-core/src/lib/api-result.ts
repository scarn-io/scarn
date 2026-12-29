import type { ApiErrorBody } from "./api-types";

/** Every call this package makes returns this shape (mirrors `@scarn/sdk`'s
 * generated `RequestResult`'s non-`throwOnError` branch: `data`/`error` are
 * mutually exclusive, discriminated on which is `undefined`).
 *
 * The narrow read-client types built on it (`RunReadClient`,
 * `WorkItemReadClient`, `TaskLogsClient`) match a real generated
 * `ScarnClient` at runtime but not structurally: `@hey-api/openapi-ts`
 * encodes every nullable field as `T | unknown`, which collapses to plain
 * `unknown` (see `./api-types.ts`). The CLI therefore narrows a real client
 * through `clientView` in `apps/cli/src/lib/api-client-views.ts`. */
export type ApiResult<TData> =
  { data: TData; error: undefined } | { data: undefined; error: ApiErrorBody };
