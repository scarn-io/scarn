import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import { runWithOutboxKickCollector } from "@scarn/core/lib/outbox/outbox-kick-collector";
import { runWithWorkNotifyScope } from "@scarn/core/tasks/task-run/application/work-notifier";
import type { WorkSignal } from "@scarn/core/tasks/task-run/application/work-signal";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { Logger } from "@scarn/observability/logging";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackInstallationRepo } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import type { InboundEventAdapter } from "../../inbound-events/application/inbound-event-adapter";
import type {
  InboundEventDispatch,
  InboundEventRepo,
} from "../../inbound-events/application/inbound-event-repo";
import { processInboundEvent } from "../../inbound-events/application/process-inbound-event";
import { slackInboundEventFromRow } from "../contracts/slack-inbound-event-projection";
import { slackEventToStored } from "./slack-event-receive-adapter";
import { handleSlackLifecycleEvent } from "./handle-slack-lifecycle-event";
import {
  ignored,
  isBotAuthored,
  SLACK_LIFECYCLE_EVENT_TYPES,
  type SlackEventOutcome,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";
import type { SlackMentionHandler } from "./slack-mention-handler";

export type ProcessSlackEventDeps = {
  inboundEventRepo: InboundEventRepo;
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

export type ProcessSlackEventResult = "processed" | "failed" | "skipped";

const dispatchOutcome = (
  outcome: SlackEventOutcome,
): InboundEventDispatch["outcome"] =>
  outcome.reason === "run_held"
    ? "held"
    : outcome.status === "started"
      ? "started"
      : outcome.status === "followed_up"
        ? "held"
        : outcome.status === "failed" || outcome.status === "rejected"
          ? "failed"
          : "skipped";

/** Slack decisions use the shared claim and independently committed rule dispatches. */
export const processSlackEvent = async (
  id: UuidV7,
  deps: ProcessSlackEventDeps,
): Promise<ProcessSlackEventResult> => {
  const startedAt = Date.now();
  const seen: {
    installationId: string | null;
    outcome: SlackEventOutcome["status"];
    event: SlackInboundEvent | null;
  } = { installationId: null, outcome: "ignored", event: null };
  const transaction: ProcessSlackEventDeps["transaction"] = (run) =>
    runWithWorkNotifyScope(deps.workSignal, deps.logger, () =>
      runWithOutboxKickCollector(async () => {
        const result = await deps.transaction(run);
        try {
          deps.outbox.kickAfterCommit();
        } catch (error) {
          deps.logger.warn(
            { err: error, slackInboundEventId: id },
            "slack outbox kick failed",
          );
        }
        return result;
      }),
    );
  const adapter: InboundEventAdapter<SlackInboundEvent> = {
    source: "slack",
    read: slackInboundEventFromRow,
    async process(event, context) {
      let outcome: SlackEventOutcome;
      if (SLACK_LIFECYCLE_EVENT_TYPES.includes(event.type)) {
        outcome = await handleSlackLifecycleEvent(
          event,
          deps.timeProvider.now(),
          deps,
          context.tx,
        );
      } else if (event.type !== "app_mention") {
        outcome = ignored("unsupported_type");
      } else if (isBotAuthored(event.payload, null)) {
        outcome = ignored("bot_message");
      } else {
        const installation = await deps.slackInstallationRepo.findByTeamId(
          event.teamId,
          context.tx,
        );
        seen.installationId = installation?.id ?? null;
        if (!installation?.isActive) {
          outcome = ignored("installation_inactive");
        } else if (isBotAuthored(event.payload, installation.botUserId)) {
          outcome = ignored("bot_message");
        } else {
          const prepared = await deps.slackMentionHandler.prepare(
            { event, installation },
            context.tx,
          );
          if (prepared.selected) {
            const selected = await context.dispatch(
              prepared.selected,
              async (tx) => {
                const result = await prepared.execute(tx);
                return {
                  outcome: dispatchOutcome(result),
                  reason: result.reason,
                  taskId: result.taskId,
                  pipelineRunId: result.pipelineRunId,
                };
              },
            );
            seen.outcome =
              selected.outcome === "started"
                ? "started"
                : selected.outcome === "held"
                  ? selected.reason === "run_held"
                    ? "started"
                    : "followed_up"
                  : selected.outcome === "failed"
                    ? "rejected"
                    : "ignored";
            for (const key of prepared.alsoMatched) {
              await context.dispatch(key, () =>
                Promise.resolve({
                  outcome: "skipped",
                  reason: "not_first_match",
                  taskId: null,
                  pipelineRunId: null,
                }),
              );
            }
            const stored = slackEventToStored(event);
            return {
              status: "processed",
              reason: selected.reason,
              payload: {
                schemaVersion: stored.schemaVersion,
                payloadJson: {
                  ...(stored.payloadJson as object),
                  senderName: prepared.senderName ?? null,
                },
              },
            };
          }
          outcome = await prepared.execute(context.tx);
        }
      }
      seen.outcome = outcome.status;
      return {
        status: outcome.status === "failed" ? "failed" : "processed",
        reason:
          outcome.reason === "channel_not_mapped"
            ? "no_matching_project"
            : outcome.reason,
      };
    },
    afterCommit(event, completion) {
      seen.event = event;
      if (completion.status === "failed") seen.outcome = "failed";
      return Promise.resolve();
    },
  };
  let result: ProcessSlackEventResult;
  try {
    result = await processInboundEvent(id, { ...deps, transaction, adapter });
  } catch (error) {
    deps.logger.error(
      { err: error, slackInboundEventId: id },
      "slack event processing failed",
    );
    result = await processInboundEvent(id, {
      ...deps,
      transaction,
      adapter: {
        ...adapter,
        process: () => Promise.resolve({ status: "failed", reason: "error" }),
      },
    });
  }
  const event = seen.event;
  deps.logger.info(
    {
      slackInboundEventId: id,
      teamId: event?.teamId,
      eventId: event?.eventId,
      outcome: result,
      durationMs: Date.now() - startedAt,
    },
    "slack event processed",
  );
  if (event?.type === "app_mention") {
    deps.analytics.capture(
      seen.installationId ?? `slack-team:${event.teamId}`,
      AnalyticsEvents.SlackMentionReceived,
      { outcome: seen.outcome },
    );
  }
  return result;
};
