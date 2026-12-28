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
  InboundEventCompletion,
  InboundEventDispatch,
  InboundEventRepo,
} from "../../inbound-events/application/inbound-event-repo";
import { processInboundEvent } from "../../inbound-events/application/process-inbound-event";
import { slackInboundEventFromRow } from "../contracts/slack-inbound-event-projection";
import { handleSlackLifecycleEvent } from "./handle-slack-lifecycle-event";
import {
  ignored,
  isBotAuthored,
  SLACK_LIFECYCLE_EVENT_TYPES,
  type SlackEventOutcome,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";
import {
  dispatchSlackMention,
  type DispatchSlackMentionDeps,
} from "./dispatch-slack-mention";
import {
  classifyDispatchFailure,
  RETRYABLE_DISPATCH,
} from "../../inbound-events/application/dispatch-integration-rules";

export type ProcessSlackEventDeps = DispatchSlackMentionDeps & {
  inboundEventRepo: InboundEventRepo;
  slackInstallationRepo: SlackInstallationRepo;
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "listSlackByInstallation" | "save"
  >;
  transaction: <T>(run: (tx: DbTransaction) => Promise<T>) => Promise<T>;
  outbox: Pick<Outbox, "kickAfterCommit">;
  workSignal: WorkSignal;
  timeProvider: TimeProvider;
  analytics: AnalyticsPort;
  logger: Logger;
};

export type ProcessSlackEventResult = "processed" | "failed" | "skipped";

/** A mention's analytics outcome: `started` when any rule started or held a run. */
const mentionOutcome = (
  completion: InboundEventCompletion,
  dispatches: InboundEventDispatch[],
): SlackEventOutcome["status"] =>
  completion.status === "failed"
    ? "failed"
    : dispatches.some(
          (dispatch) =>
            dispatch.outcome === "started" || dispatch.outcome === "held",
        )
      ? "started"
      : dispatches.some((dispatch) => dispatch.outcome === "failed")
        ? "rejected"
        : "ignored";

/**
 * Lifecycle events revoke installations; an `app_mention` from an active
 * workspace is dispatched to its projects' rules ({@link dispatchSlackMention}),
 * each rule's effects and decision committing independently.
 */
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
    retryDispatch: {
      reason: RETRYABLE_DISPATCH,
      classify: classifyDispatchFailure,
    },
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
          const { completion, dispatches } = await dispatchSlackMention(
            { id, event, installation },
            deps,
            context,
          );
          seen.outcome = mentionOutcome(completion, dispatches);
          return completion;
        }
      }
      seen.outcome = outcome.status;
      return {
        status: outcome.status === "failed" ? "failed" : "processed",
        reason: outcome.reason,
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
