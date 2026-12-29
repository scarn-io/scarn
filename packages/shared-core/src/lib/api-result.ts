import type { ApiErrorBody } from "./api-types";

/** Every call this package makes returns this shape (mirrors `@scarn/sdk`'s
 * generated `RequestResult`'s non-`throwOnError` branch: `data`/`error` are
 * mutually exclusive, discriminated on which is `undefined`).
 *
 * The narrow client types built on it (`RunReadClient`,
 * `WorkItemReadClient`, `TaskRunDebugClient`, ...) take their response
 * bodies from the generated `ScarnClient` (see `./api-responses.ts`), so a
 * real client satisfies them structurally; `clientView` in
 * `apps/cli/src/lib/api-client-views.ts` checks that at compile time. */
export type ApiResult<TData> =
  { data: TData; error: undefined } | { data: undefined; error: ApiErrorBody };
