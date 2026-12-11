import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import {
  runWithOutboxKickCollector,
  type OutboxKickCollector,
} from "@scarn/core/lib/outbox/outbox-kick-collector";
import { runWithWorkNotifyScope } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { WorkSignal } from "@scarn/core/tasks/task-run/application/work-signal";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { Logger } from "@scarn/observability/logging";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackInstallationRepo } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import { handleSlackLifecycleEvent } from "./handle-slack-lifecycle-event";
import {
  ignored,
  isBotAuthored,
  SLACK_LIFECYCLE_EVENT_TYPES,
  type SlackEventOutcome,
  type SlackInboundEvent,
  type SlackInboundEventFinalStatus,
} from "../domain/slack-inbound-event";
import type { SlackInboundEventRepo } from "./slack-inbound-event-repo";
import type { SlackMentionHandler } from "./slack-mention-handler";

export type ProcessSlackEventDeps = {
  slackInboundEventRepo: SlackInboundEventRepo;
  slackInstallationRepo: SlackInstallationRepo;
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "listSlackByInstallation" | "save"
  >;
  slackMentionHandler: SlackMentionHandler;
  transaction: <T>(run: (tx: DbTransaction) => Promise<T>) => Promise<T>;
  outbox: Pick<Outbox, "kickAfterCommit">;
  workSignal: WorkSignal;
  timeProvider: TimeProvider;
  analytics: AnalyticsPort;
  logger: Logger;
};

/** `skipped`: already processed, or being processed by someone else. */
export type ProcessSlackEventResult = SlackInboundEventFinalStatus | "skipped";

const decide = async (
  event: SlackInboundEvent,
  deps: ProcessSlackEventDeps,
  tx: DbTransaction,
  seen: { installationId: string | null },
): Promise<SlackEventOutcome> => {
  if (SLACK_LIFECYCLE_EVENT_TYPES.includes(event.type)) {
    return await handleSlackLifecycleEvent(
      event,
      deps.timeProvider.now(),
      deps,
      tx,
    );
  }
  if (event.type !== "app_mention") {
    return ignored("unsupported_type");
  }
  if (isBotAuthored(event.payload, null)) {
    return ignored("bot_message");
  }
  const installation = await deps.slackInstallationRepo.findByTeamId(
    event.teamId,
    tx,
  );
  seen.installationId = installation?.id ?? null;
  if (!installation?.isActive) {
    return ignored("installation_inactive");
  }
  if (isBotAuthored(event.payload, installation.botUserId)) {
    return ignored("bot_message");
  }
  return await deps.slackMentionHandler.handle({ event, installation }, tx);
};

type Finished = {
  result: ProcessSlackEventResult;
  event: { eventId: string; teamId: string; type: string } | null;
};

const claimAndFinish = (
  id: UuidV7,
  deps: ProcessSlackEventDeps,
  run: (
    event: SlackInboundEvent,
    tx: DbTransaction,
  ) => Promise<SlackEventOutcome>,
): Promise<Finished> =>
  deps.transaction(async (tx) => {
    const claimed = await deps.slackInboundEventRepo.claimReceived(id, tx);
    if (!claimed) {
      return { result: "skipped", event: null };
    }
    const outcome: SlackEventOutcome = claimed.read.success
      ? await run(claimed.read.value, tx)
      : {
          status: "failed",
          reason: "unreadable",
          taskId: null,
          pipelineRunId: null,
        };
    await deps.slackInboundEventRepo.finish(
      id,
      outcome,
      deps.timeProvider.now(),
      tx,
    );
    return {
      result: outcome.status,
      event: claimed.read.success
        ? {
            eventId: claimed.read.value.eventId,
            teamId: claimed.read.value.teamId,
            type: claimed.read.value.type,
          }
        : null,
    };
  });

const processClaimed = async (
  id: UuidV7,
  deps: ProcessSlackEventDeps,
  collector: OutboxKickCollector,
): Promise<ProcessSlackEventResult> => {
  const startedAt = Date.now();
  const seen: { installationId: string | null } = { installationId: null };
  let finished: Finished;
  try {
    finished = await claimAndFinish(id, deps, (event, tx) =>
      decide(event, deps, tx, seen),
    );
  } catch (error) {
    collector.take();
    deps.logger.error(
      { err: error, slackInboundEventId: id },
      "slack event processing failed",
    );
    finished = await claimAndFinish(id, deps, () =>
      Promise.resolve({
        status: "failed",
        reason: "error",
        taskId: null,
        pipelineRunId: null,
      }),
    );
  }
  deps.outbox.kickAfterCommit();
  deps.logger.info(
    {
      slackInboundEventId: id,
      teamId: finished.event?.teamId,
      eventId: finished.event?.eventId,
      outcome: finished.result,
      durationMs: Date.now() - startedAt,
    },
    "slack event processed",
  );
  if (finished.event?.type === "app_mention" && finished.result !== "skipped") {
    deps.analytics.capture(
      seen.installationId ?? `slack-team:${finished.event.teamId}`,
      AnalyticsEvents.SlackMentionReceived,
      { outcome: finished.result },
    );
  }
  return finished.result;
};

/**
 * Processes one stored Slack event, after the HTTP response or from the
 * sweep, in its own transaction. The row is claimed only while still
 * `received`, so concurrent processors handle it once. A bot's message
 * (any `bot_id`, or Scarn's own bot user) is ignored so Scarn never answers
 * itself; an unknown or removed workspace is ignored; `app_mention` goes to
 * the {@link SlackMentionHandler}. `app_uninstalled` and `tokens_revoked`
 * revoke the installation ({@link handleSlackLifecycleEvent}). If processing throws, its work is rolled back and the row is marked
 * `failed`. Once the transaction commits, workers are woken for the Tasks
 * it queued and the outbox messages it enqueued are kicked, and a
 * mention's outcome is reported as `slack_mention_received`. Logs ids,
 * outcome and duration only, never message text.
 */
export const processSlackEvent = (
  id: UuidV7,
  deps: ProcessSlackEventDeps,
): Promise<ProcessSlackEventResult> =>
  runWithWorkNotifyScope(deps.workSignal, deps.logger, () =>
    runWithOutboxKickCollector((collector) =>
      processClaimed(id, deps, collector),
    ),
  );
