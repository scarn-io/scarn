import type { ScarnClient } from "@scarn/sdk/client";

/**
 * The success body of one generated `ScarnClient` operation, e.g.
 * `ResponseOf<"tasks", "getTask">`. The response types this package reads
 * are aliases of these, so they follow the API's OpenAPI spec instead of
 * being kept in sync by hand.
 */
export type ResponseOf<
  N extends keyof ScarnClient,
  M extends keyof ScarnClient[N],
> = ScarnClient[N][M] extends (...args: never[]) => unknown
  ? SuccessData<Awaited<ReturnType<ScarnClient[N][M]>>>
  : never;

type SuccessData<R> = R extends { data: infer D; error: undefined } ? D : never;

/** One element of an operation's success body when that body is an array. */
export type ResponseItemOf<
  N extends keyof ScarnClient,
  M extends keyof ScarnClient[N],
> = ResponseOf<N, M> extends readonly (infer I)[] ? I : never;
