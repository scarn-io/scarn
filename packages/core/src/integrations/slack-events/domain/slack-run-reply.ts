import type { AnyJsonObject } from "@scarn/core/common/contracts/json";

/**
 * The text a run started from Slack posts back to its thread: its output's
 * `reply` (decision 13 of `docs/plans/slack-mention-pipelines.md`), or null
 * when the output has no string `reply`.
 */
export const slackRunReplyOf = (output: AnyJsonObject | null): string | null => {
  const reply = output?.["reply"];
  return typeof reply === "string" ? reply : null;
};
