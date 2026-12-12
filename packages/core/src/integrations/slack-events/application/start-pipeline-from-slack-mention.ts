import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  resolveTargetArgs,
  selectTargets,
  type SlackMentionEventContext,
} from "@scarn/core/pipeline-definitions/automation/application/automation-event-context";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import { SLACK_THREAD_RUN_LIMIT } from "@scarn/core/pipeline-executions/pipeline-run/application/run-admission";
import {
  startNoWorkItemPipeline,
  type StartNoWorkItemPipelineDeps,
  type StartNoWorkItemPipelineResult,
} from "@scarn/core/pipeline-executions/pipeline-run/application/start-no-work-item-pipeline";
import type { AutomationTargetJson } from "@scarn/sdk/contracts/automation-document";
import { slackMessageOrderingKey } from "../contracts/slack-message-payload-stored";
import { ignored, type SlackInboundEvent } from "../domain/slack-inbound-event";
import { slackThreadKeyOf } from "../domain/slack-thread";
import type { SlackDirectory } from "./slack-directory";
import {
  enqueueSlackMentionReply,
  rejectSlackMention,
  slackMentionRequestOf,
  type SlackMention,
} from "./slack-mention";
import type {
  PreparedSlackMention,
  SlackMentionHandler,
} from "./slack-mention-handler";
import type { InboundEventDispatchKey } from "../../inbound-events/application/inbound-event-adapter";
import type { SlackThreadRepo } from "./slack-thread-repo";

export type StartPipelineFromSlackMentionDeps = StartNoWorkItemPipelineDeps & {
  automationRepo: Pick<AutomationRepo, "listEnabledProjectAutomations">;
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "findSlackByChannel" | "save"
  >;
  slackThreadRepo: Pick<SlackThreadRepo, "findByKey" | "findOrCreate">;
  slackDirectory: Pick<SlackDirectory, "userDisplayName" | "channelName">;
  outbox: Pick<Outbox, "enqueue">;
  timeProvider: TimeProvider;
};

type PipelineTarget = Extract<AutomationTargetJson, { kind: "pipeline" }>;

type Selection = {
  automationId: UuidV7;
  key: InboundEventDispatchKey;
  target: AutomationTargetJson;
  /** Durable identities of matching rules after the first. */
  alsoMatched: InboundEventDispatchKey[];
};

/** Thrown inside the start's savepoint so a start that didn't happen leaves nothing behind. */
class StartRolledBack extends Error {
  constructor(
    readonly result: Exclude<
      StartNoWorkItemPipelineResult,
      { outcome: "started" | "held" }
    >,
  ) {
    super(result.outcome);
  }
}

/**
 * The `slack.mention` rules of the project's enabled automations, in
 * automation key then rule order (decision 10): the first that picks a
 * target, and the keys of every later one that would have.
 */
const selectTarget = async (
  context: SlackMentionEventContext,
  integration: SlackProjectIntegration,
  deps: StartPipelineFromSlackMentionDeps,
  tx: DbTransaction,
): Promise<Selection | null> => {
  const automations = await deps.automationRepo.listEnabledProjectAutomations(
    integration.projectId,
    tx,
  );
  let selection: Selection | null = null;
  for (const { automation, latestVersion } of automations) {
    for (const rule of latestVersion?.document.rules ?? []) {
      if (rule.event !== "integrations.slack.mention") {
        continue;
      }
      const [target] = selectTargets(rule, context);
      if (!target) {
        continue;
      }
      const key = {
        projectId: integration.projectId,
        automationId: automation.id,
        ruleKey: rule.key,
      };
      if (selection) {
        selection.alsoMatched.push(key);
      } else {
        selection = {
          automationId: automation.id,
          key,
          target,
          alsoMatched: [],
        };
      }
    }
  }
  return selection;
};

const eventContextOf = async (
  mention: SlackMention,
  request: string,
  integration: SlackProjectIntegration,
  deps: StartPipelineFromSlackMentionDeps,
): Promise<{
  context: SlackMentionEventContext;
  senderName: string | null;
}> => {
  const { payload } = mention.event;
  const [userName, channelName] = await Promise.all([
    deps.slackDirectory.userDisplayName(mention.installation, mention.user),
    deps.slackDirectory.channelName(
      mention.installation,
      mention.thread.channelId,
    ),
  ]);
  const context: SlackMentionEventContext = {
    event: "integrations.slack.mention",
    projectId: integration.projectId,
    mention: {
      text: request,
      userId: mention.user,
      userName: userName ?? mention.user,
      ts: payload.ts ?? mention.thread.threadTs,
    },
    thread: {
      key: slackMessageOrderingKey(mention.thread),
      channelId: mention.thread.channelId,
      channelName: channelName ?? mention.thread.channelId,
      threadTs: mention.thread.threadTs,
      isNew: payload.threadTs === null || payload.threadTs === payload.ts,
    },
  };
  return { context, senderName: userName };
};

/**
 * Starts (or holds) the selected pipeline in a savepoint, owned by the
 * thread's `slack_threads` row, which is written here: a start that is
 * skipped or fails rolls the row back with it.
 */
const startRun = async (
  mention: SlackMention,
  integration: SlackProjectIntegration,
  selection: Selection & { target: PipelineTarget },
  context: SlackMentionEventContext,
  deps: StartPipelineFromSlackMentionDeps,
  tx: DbTransaction,
) =>
  await tx.transaction(async (savepoint) => {
    const existed =
      (await deps.slackThreadRepo.findByKey(mention.thread, savepoint)) !==
      null;
    const thread = await deps.slackThreadRepo.findOrCreate(
      { ...mention.thread, slackIntegrationId: integration.id },
      savepoint,
    );
    const result = await startNoWorkItemPipeline(
      {
        projectId: integration.projectId,
        pipelineKey: selection.target.to,
        input: resolveTargetArgs(selection.target.args, context) ?? {},
        owner: { slackThreadId: thread.id },
        limit: SLACK_THREAD_RUN_LIMIT,
        starter: {
          automationId: selection.automationId,
          slack: { threadId: thread.id, eventId: mention.event.eventId },
        },
      },
      deps,
      savepoint,
    );
    if (result.outcome === "skipped" || result.outcome === "failed") {
      throw new StartRolledBack(result);
    }
    return { ...result, threadIsNew: !existed };
  });

/**
 * An `@scarn` mention runs the project's enabled automations (decisions 10,
 * 11, 14 and 15 of `docs/plans/slack-mention-pipelines.md`), with
 * read-only preparation followed by transactional effects:
 *
 * - An unmapped channel, or a request that is empty once the bot's mention
 *   is removed, is refused with an ephemeral message to the sender.
 * - The first `slack.mention` rule (automation key, then rule order) whose
 *   routes pick a target decides; later matches are recorded on the event.
 *   No match: the "isn't set up" ephemeral, `ignored: no_rule`. A `skip`
 *   target: nothing posted, `ignored: skipped`.
 * - A pipeline target starts with no work item, owned by the thread's
 *   `slack_threads` row (written now), at one open run per thread and ten
 *   waiting: the run starts, or is held behind the thread's open run
 *   (`run_held`), or the thread is full (the "busy" ephemeral).
 * - A start that fails (no such pipeline, no current version, input that
 *   doesn't fit) gets the "couldn't start" ephemeral and sets the
 *   integration's `last_error`.
 * - The first run in a thread is acked (👀, "On it", **View run**); a held
 *   run says it's queued; a later run in the thread gets 👀 only.
 */
export const preparePipelineFromSlackMention = async (
  input: { event: SlackInboundEvent; installation: SlackInstallationEntity },
  deps: StartPipelineFromSlackMentionDeps,
  tx: DbTransaction,
): Promise<PreparedSlackMention> => {
  const unselected = (
    execute: PreparedSlackMention["execute"],
  ): PreparedSlackMention => ({
    selected: null,
    alsoMatched: [],
    execute,
  });
  const { event, installation } = input;
  const { channel, ts, threadTs, user } = event.payload;
  if (!channel || !ts || !user) {
    return unselected(() => Promise.resolve(ignored("incomplete_mention")));
  }
  const mention: SlackMention = {
    event,
    installation,
    user,
    thread: slackThreadKeyOf({
      teamId: event.teamId,
      channelId: channel,
      ts,
      threadTs,
    }),
  };

  const integration = await deps.projectIntegrationRepo.findSlackByChannel(
    event.teamId,
    channel,
    tx,
  );
  if (!integration) {
    return unselected(async (tx) =>
      rejectSlackMention(
        mention,
        { reason: "channel_not_mapped", subject: null },
        null,
        deps,
        tx,
      ),
    );
  }
  const { projectId } = integration;

  const request = await slackMentionRequestOf(mention, deps);
  if (request.length === 0) {
    return unselected(async (tx) =>
      rejectSlackMention(
        mention,
        { reason: "empty_request", subject: null },
        projectId,
        deps,
        tx,
      ),
    );
  }

  const { context, senderName } = await eventContextOf(
    mention,
    request,
    integration,
    deps,
  );
  const selection = await selectTarget(context, integration, deps, tx);
  if (!selection) {
    return unselected(async (tx) => {
      await enqueueSlackMentionReply(
        mention,
        { kind: "ephemeral", reason: "no_rule", subject: null },
        projectId,
        deps,
        tx,
      );
      return ignored("no_rule");
    });
  }
  const { target } = selection;
  return {
    selected: selection.key,
    alsoMatched: selection.alsoMatched,
    senderName,
    execute: async (tx) => {
      if (target.kind !== "pipeline") {
        return { ...ignored("skipped"), senderName };
      }

      let started: Awaited<ReturnType<typeof startRun>>;
      try {
        started = await startRun(
          mention,
          integration,
          { ...selection, target },
          context,
          deps,
          tx,
        );
      } catch (error) {
        const failure =
          error instanceof StartRolledBack
            ? error.result
            : error instanceof CoreValidationError
              ? { outcome: "failed" as const, error }
              : null;
        if (!failure) {
          throw error;
        }
        if (failure.outcome === "failed") {
          await deps.projectIntegrationRepo.save(
            integration.withLastError(
              failure.error.message,
              deps.timeProvider.now(),
            ),
            tx,
          );
        }
        const refused = await rejectSlackMention(
          mention,
          failure.outcome === "skipped"
            ? { reason: "thread_busy", subject: null }
            : { reason: "start_failed", subject: target.to },
          projectId,
          deps,
          tx,
        );
        return { ...refused, senderName };
      }

      const held = started.outcome === "held";
      await enqueueSlackMentionReply(
        mention,
        held || started.threadIsNew
          ? { kind: "run_ack", ref: started.run.id, held }
          : { kind: "reaction" },
        projectId,
        deps,
        tx,
      );
      return {
        status: "started",
        reason: held ? "run_held" : null,
        taskId: null,
        pipelineRunId: started.run.id,
        senderName,
      };
    },
  };
};

/** The {@link SlackMentionHandler} that runs automations; `deps` is read per mention. */
export const createStartPipelineSlackMentionHandler = (
  deps: () => StartPipelineFromSlackMentionDeps,
): SlackMentionHandler => ({
  prepare: (input, tx) => preparePipelineFromSlackMention(input, deps(), tx),
});
