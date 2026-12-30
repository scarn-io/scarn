import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { SlackEventContext } from "@scarn/core/pipeline-definitions/automation/application/automation-event-context";
import type { JsonValue } from "@scarn/shared-core/pipelines";
import {
  completionOfDispatches,
  dispatchIntegrationRules,
  type DispatchIntegrationRulesDeps,
} from "../../inbound-events/application/dispatch-integration-rules";
import type { InboundEventProcessingContext } from "../../inbound-events/application/inbound-event-adapter";
import type {
  InboundEventCompletion,
  InboundEventDispatch,
} from "../../inbound-events/application/inbound-event-repo";
import { slackEnvelopeOf } from "../domain/slack-envelope";
import type { SlackInboundEvent } from "../domain/slack-inbound-event";
import type { SlackEventPayload } from "../contracts/slack-event-payload";

export type DispatchSlackMentionDeps = DispatchIntegrationRulesDeps & {
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "listSlackByInstallation"
  >;
};

/** Rows stored before the raw event was kept: the fields processing read, in Slack's names. */
const keptFieldsOf = (payload: SlackEventPayload): Record<string, JsonValue> =>
  Object.fromEntries(
    Object.entries({
      type: payload.type,
      channel: payload.channel,
      ts: payload.ts,
      thread_ts: payload.threadTs,
      text: payload.text,
      user: payload.user,
      event_ts: payload.eventTs,
    }).filter(([, value]) => value !== null),
  );

/**
 * An `@scarn` mention dispatched like a GitHub delivery (ADR 0042): every
 * project whose active Slack integration links the event's workspace fires
 * each enabled automation's matching `integrations.slack.mention` rule with
 * its first matching route, recording one dispatch per rule. Channels are
 * filtered only by each rule's `when`. Nothing is posted to Slack: a
 * workspace no project links is `no_matching_project`, a mention no rule
 * handles is `no_rule`, and a full thread is the rule's
 * `skipped: concurrency_full`.
 */
export const dispatchSlackMention = async (
  input: {
    id: UuidV7;
    event: SlackInboundEvent;
    installation: SlackInstallationEntity;
  },
  deps: DispatchSlackMentionDeps,
  processing: InboundEventProcessingContext,
): Promise<{
  completion: InboundEventCompletion;
  dispatches: InboundEventDispatch[];
}> => {
  const { event, installation } = input;
  const { payload } = event;
  const { channel, ts, user } = payload;
  if (!channel || !ts || !user) {
    return {
      completion: { status: "processed", reason: "incomplete_mention" },
      dispatches: [],
    };
  }
  const integrations = (
    await deps.projectIntegrationRepo.listSlackByInstallation(
      installation.id,
      processing.tx,
    )
  ).filter((integration) => integration.status === "active");
  if (integrations.length === 0) {
    return {
      completion: { status: "processed", reason: "no_matching_project" },
      dispatches: [],
    };
  }
  const context: SlackEventContext = {
    event: "integrations.slack.mention",
    slack: slackEnvelopeOf({
      teamId: event.teamId,
      eventId: event.eventId,
      channelId: channel,
      userId: user,
      ts,
      threadTs: payload.threadTs,
      text: payload.text,
      botUserId: installation.botUserId,
    }),
    payload: payload.raw ?? keptFieldsOf(payload),
  };
  const { completed, failures } = await dispatchIntegrationRules(
    input.id,
    [...new Set(integrations.map((integration) => integration.projectId))].map(
      (projectId) => ({ projectId, context }),
    ),
    deps,
    processing,
  );
  if (completed.length > 0) {
    return {
      completion: completionOfDispatches(completed),
      dispatches: completed,
    };
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Slack mention dispatch failed");
  }
  return {
    completion: { status: "processed", reason: "no_rule" },
    dispatches: [],
  };
};
