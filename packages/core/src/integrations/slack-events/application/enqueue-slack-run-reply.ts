import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { isSlackIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import {
  noRunEndedEffects,
  type PipelineRunEndedPort,
} from "@scarn/core/pipeline-executions/pipeline-run/application/pipeline-run-ended-port";
import type { PipelineRunEntity } from "@scarn/core/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import type { RunCompletion } from "@scarn/core/pipeline-executions/pipeline-run/domain/run-completion";
import {
  SLACK_MESSAGE_TOPIC,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
  type SlackMessagePayload,
} from "../contracts/slack-message-payload-stored";
import { slackRunReplyOf } from "../domain/slack-run-reply";
import type { SlackThreadRepo } from "./slack-thread-repo";

export type SlackRunEndedDeps = {
  slackThreadRepo: Pick<SlackThreadRepo, "findById">;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "findById">;
  outbox: Pick<Outbox, "enqueue">;
};

type RunEnd =
  | { kind: "run_reply" | "run_cancelled" }
  | { kind: "run_failed"; noReply: boolean };

const runEndOf = (
  run: PipelineRunEntity,
  completion: RunCompletion,
): RunEnd => {
  switch (completion.status) {
    case "succeeded":
      return slackRunReplyOf(run.outputJson) === null
        ? { kind: "run_failed", noReply: true }
        : { kind: "run_reply" };
    case "failed":
      return { kind: "run_failed", noReply: false };
    case "cancelled":
      return { kind: "run_cancelled" };
  }
};

/**
 * The {@link PipelineRunEndedPort} that tells a run's Slack thread how it
 * ended (decision 13 of `docs/plans/slack-mention-pipelines.md`): when the
 * run was started from a Slack thread (`startedBySlackThreadId`), enqueues
 * a `run_reply` (succeeded with `output.reply`), `run_failed` (failed, or
 * succeeded with no `reply`) or `run_cancelled` in the caller's
 * transaction. The dedupe key holds the run's `completedAt`, so a re-run of
 * that transaction posts once and a reopened run's next end posts again.
 * The reply, error and canceller are read when the message is sent.
 */
export const slackRunEndedPort = (
  deps: SlackRunEndedDeps,
): PipelineRunEndedPort => ({
  async ended(run, completion, tx) {
    if (run.startedBySlackThreadId === null || run.completedAt === null) {
      return noRunEndedEffects();
    }
    const thread = await deps.slackThreadRepo.findById(
      run.startedBySlackThreadId,
      tx,
    );
    const integration = thread
      ? await deps.projectIntegrationRepo.findById(
          thread.slackIntegrationId,
          tx,
        )
      : null;
    if (!thread || !integration || !isSlackIntegration(integration)) {
      return noRunEndedEffects();
    }
    const payload: SlackMessagePayload = {
      installationId: integration.installationRef,
      channelId: thread.channelId,
      threadTs: thread.threadTs,
      ref: run.id,
      completedAt: run.completedAt.toISOString(),
      ...runEndOf(run, completion),
    };
    await tx.transaction(async (savepoint) => {
      await deps.outbox.enqueue(savepoint, {
        topic: SLACK_MESSAGE_TOPIC,
        dedupeKey: slackMessageDedupeKey(payload),
        orderingKey: slackMessageOrderingKey(thread),
        projectId: run.projectId,
        payload,
      });
    });
    return noRunEndedEffects();
  },
});
