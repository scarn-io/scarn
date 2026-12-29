import type { AuthenticatedApi } from "./cli-api-client";

type ScarnClient = AuthenticatedApi["client"];

type RequestOf<TOperation> = TOperation extends (options: infer O) => unknown
  ? O
  : never;

/**
 * `TView` with every operation replaced by `never` unless the generated client
 * has an operation of that name that accepts the view's request shape.
 */
type CheckedView<TView> = {
  [N in keyof TView]: N extends keyof ScarnClient
    ? {
        [M in keyof TView[N]]: M extends keyof ScarnClient[N]
          ? RequestOf<TView[N][M]> extends RequestOf<ScarnClient[N][M]>
            ? TView[N][M]
            : never
          : never;
      }
    : never;
};

/**
 * The one place the CLI narrows the generated `ScarnClient` to a hand-written
 * client view from `@scarn/shared-core` (`RunReadClient`, `TaskActionClient`,
 * ...). Operation names and request shapes are checked against the generated
 * client; response shapes are asserted, because the generated types encode
 * nullable JSON fields as `unknown` and lag the views on a few fields
 * (`VisitThreadRun.messages`, `SentVisitMessage.message.taskId`, newer enum
 * members such as `mcp_tool` step kinds and `integration` starters).
 */
export function clientView<TView extends CheckedView<TView>>(
  client: ScarnClient,
): TView {
  return client as unknown as TView;
}
