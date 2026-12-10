import type { Logger } from "@scarn/observability/logging";
import { isUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import {
  SLACK_AUTH_LOST_CODES,
  SlackApiError,
  type SlackApiErrorCode,
} from "@scarn/core/integrations/slack-api/domain/slack-api-error";
import {
  SLACK_CHANNEL_ERROR_CODES,
  describeChannelError,
  slackSendOutcomeOf,
} from "./slack-send-outcome";
import type { SlackBotTokenReader } from "@scarn/core/integrations/slack-installation/application/slack-bot-token-reader";
import type { SlackInstallationRepo } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import { revokeSlackInstallation } from "@scarn/core/integrations/slack-installation/application/revoke-slack-installation";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  OutboxHandler,
  OutboxPolicy,
  OutboxSendOutcome,
} from "@scarn/core/lib/outbox/outbox-handler";
import type { OutboxMessage } from "@scarn/core/lib/outbox/outbox-message";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { OrgRepo } from "@scarn/core/organizations/organization/application/org-repo";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { resolveProjectOwnerUsernames } from "@scarn/core/projects/project/application/resolve-project-owner-usernames";
import { namedRunError } from "@scarn/core/tasks/task/domain/run-error";
import type { SlackReplyReader } from "../application/slack-reply-reader";
import type { SlackThreadRepo } from "../application/slack-thread-repo";
import {
  SLACK_MESSAGE_TOPIC,
  readStoredSlackMessagePayload,
  type SlackMessagePayload,
} from "../contracts/slack-message-payload-stored";
import {
  readStoredSlackMessageResult,
  type SlackMessageResult,
} from "../contracts/slack-message-result-stored";
import {
  renderSlackMessage,
  type SlackMessageView,
} from "../domain/slack-message-blocks";
import type { SlackThreadKey } from "../domain/slack-thread";

/** Decision 19 of `docs/plans/slack-integration.md`. */
export const SLACK_MESSAGE_POLICY: OutboxPolicy = {
  maxAgeMs: 24 * 60 * 60 * 1000,
  maxAttempts: 20,
  leaseForMs: 30_000,
  retryOnUnknownOutcome: "once",
  concurrency: 5,
};

export const SLACK_ACK_REACTION = "eyes";

/** A reaction Slack refuses for these is skipped; the message still posts. */
const SLACK_REACTION_SKIPPED_CODES: readonly SlackApiErrorCode[] = [
  "already_reacted",
  "message_not_found",
  "too_many_reactions",
];

export const SLACK_BOT_TOKEN_UNREADABLE_CODE = "slack_bot_token_unreadable";

export type SlackMessageOutboxDeps = {
  slackInstallationRepo: Pick<SlackInstallationRepo, "findById" | "save">;
  slackBotTokens: SlackBotTokenReader;
  slackWebApi: Pick<
    SlackWebApi,
    "postMessage" | "postEphemeral" | "addReaction"
  >;
  slackThreadRepo: Pick<SlackThreadRepo, "findByKey" | "setAckTs">;
  slackReplyReader: SlackReplyReader;
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "findSlackByChannel" | "listSlackByInstallation" | "save"
  >;
  projectRepo: Pick<ProjectRepo, "load">;
  orgRepo: OrgRepo;
  usernameReader: UsernameReader;
  /** The web app's public base URL; null leaves links out. */
  appUrl: string | null;
  timeProvider: TimeProvider;
  analytics: AnalyticsPort;
  logger: Logger;
};

type Outcome = OutboxSendOutcome<SlackMessageResult>;

const cancelled = (reason: string): Outcome => ({ kind: "cancelled", reason });

const threadKeyOf = (
  installation: SlackInstallationEntity,
  payload: SlackMessagePayload,
): SlackThreadKey => ({
  teamId: installation.teamId,
  channelId: payload.channelId,
  threadTs: payload.threadTs,
});

/**
 * The `slack.message` sender (decision 19 of
 * `docs/plans/slack-integration.md`). `send` loads the installation (gone
 * or revoked: cancelled), what the message is about (gone: cancelled) and
 * the thread, renders with `slack-message-blocks.ts` and posts; an `ack`
 * first adds the 👀 reaction on the mention, and a `reaction` is the 👀
 * alone. `onSent` reports `slack_reply_sent` and records an ack's `ts` on
 * its thread; `onGaveUp` sets the integration's `last_error` for a channel
 * Slack refuses and revokes the installation (`revokeSlackInstallation`)
 * when Slack rejects its token.
 *
 * `deps` is read per call, so the handler can be registered before the app
 * context that provides them is built.
 */
export const createSlackMessageOutboxHandler = (
  getDeps: () => SlackMessageOutboxDeps,
): OutboxHandler<SlackMessagePayload, SlackMessageResult> => {
  const projectBaseUrl = async (projectId: UuidV7): Promise<string | null> => {
    const deps = getDeps();
    if (deps.appUrl === null) return null;
    const project = await deps.projectRepo.load(projectId);
    if (!project) return null;
    const owner = (
      await resolveProjectOwnerUsernames([project], {
        orgRepo: deps.orgRepo,
        usernameReader: deps.usernameReader,
      })
    ).get(project.id);
    return owner === undefined
      ? null
      : `${deps.appUrl}/${encodeURIComponent(owner)}/${encodeURIComponent(project.slug)}`;
  };

  const taskUrl = async (
    projectId: UuidV7,
    taskId: UuidV7,
  ): Promise<string | null> => {
    const base = await projectBaseUrl(projectId);
    return base === null ? null : `${base}/runs/tasks/${taskId}`;
  };

  const cancellerName = async (byUserId: string | null) => {
    if (byUserId === null) return null;
    const { usernameReader } = getDeps();
    if (!isUuidV7(byUserId)) return null;
    const found = await usernameReader.loadUsernamesByUserId([byUserId]);
    return found.get(byUserId)?.username ?? null;
  };

  /** What to render, or why there's nothing to post. */
  const viewOf = async (
    payload: Exclude<SlackMessagePayload, { kind: "reaction" }>,
  ): Promise<SlackMessageView | { gone: string }> => {
    const { slackReplyReader } = getDeps();
    switch (payload.kind) {
      case "ack": {
        const task = await slackReplyReader.task(payload.ref);
        return task
          ? {
              kind: "ack",
              taskUrl: await taskUrl(task.projectId, task.id),
              waitingFor: task.waiting,
            }
          : { gone: "task_gone" };
      }
      case "answer": {
        const answer = await slackReplyReader.answer(payload.ref);
        return answer
          ? {
              kind: "answer",
              body: answer.body,
              branch: answer.branch,
              runUrl: await taskUrl(answer.projectId, answer.taskId),
            }
          : { gone: "agent_message_gone" };
      }
      case "failed": {
        const run = await slackReplyReader.failedRun(payload.ref);
        if (!run) return { gone: "run_gone" };
        const url = await taskUrl(run.projectId, run.taskId);
        return {
          kind: "failed",
          error: namedRunError(run),
          runUrl: url,
          taskUrl: url,
        };
      }
      case "cancelled": {
        const task = await slackReplyReader.task(payload.ref);
        return task
          ? {
              kind: "cancelled",
              by: await cancellerName(payload.byUserId),
              taskUrl: await taskUrl(task.projectId, task.id),
            }
          : { gone: "task_gone" };
      }
      case "ephemeral":
        return {
          kind: "ephemeral",
          reason: payload.reason,
          subject: payload.subject,
        };
    }
  };

  const react = async (
    token: string,
    payload: SlackMessagePayload,
    mentionTs: string,
  ): Promise<void> => {
    try {
      await getDeps().slackWebApi.addReaction(token, {
        channel: payload.channelId,
        timestamp: mentionTs,
        name: SLACK_ACK_REACTION,
      });
    } catch (error) {
      if (
        error instanceof SlackApiError &&
        error.code !== null &&
        SLACK_REACTION_SKIPPED_CODES.includes(error.code)
      ) {
        return;
      }
      throw error;
    }
  };

  const post = async (
    token: string,
    payload: SlackMessagePayload,
    view: SlackMessageView,
  ): Promise<SlackMessageResult> => {
    const { slackWebApi } = getDeps();
    const { text, blocks } = renderSlackMessage(view);
    if (payload.kind === "ephemeral") {
      const posted = await slackWebApi.postEphemeral(token, {
        channel: payload.channelId,
        user: payload.user,
        threadTs: payload.threadTs,
        text,
        blocks,
      });
      return { ts: posted.messageTs };
    }
    const posted = await slackWebApi.postMessage(token, {
      channel: payload.channelId,
      threadTs: payload.threadTs,
      text,
      blocks,
      unfurlLinks: false,
      unfurlMedia: false,
    });
    return { ts: posted.ts };
  };

  const send = async (payload: SlackMessagePayload): Promise<Outcome> => {
    const deps = getDeps();
    const installation = isUuidV7(payload.installationId)
      ? await deps.slackInstallationRepo.findById(payload.installationId)
      : null;
    if (!installation?.isActive) {
      return cancelled(
        installation ? "installation_revoked" : "installation_gone",
      );
    }
    if (payload.kind !== "ephemeral") {
      const thread = await deps.slackThreadRepo.findByKey(
        threadKeyOf(installation, payload),
      );
      if (!thread) return cancelled("thread_gone");
    }
    const view = payload.kind === "reaction" ? null : await viewOf(payload);
    if (view !== null && "gone" in view) {
      return cancelled(view.gone);
    }

    let token: string;
    try {
      token = deps.slackBotTokens.read(installation);
    } catch (error) {
      deps.logger.error(
        { err: error, installationId: installation.id },
        "Slack bot token unreadable",
      );
      return { kind: "failed", code: SLACK_BOT_TOKEN_UNREADABLE_CODE };
    }

    try {
      const mentionTs =
        payload.kind === "reaction" || payload.kind === "ack"
          ? payload.mentionTs
          : null;
      if (mentionTs !== null) {
        await react(token, payload, mentionTs);
      }
      return {
        kind: "sent",
        result:
          view === null
            ? { ts: mentionTs ?? payload.threadTs }
            : await post(token, payload, view),
      };
    } catch (error) {
      if (error instanceof SlackApiError) {
        return slackSendOutcomeOf(error);
      }
      throw error;
    }
  };

  const payloadOf = (message: OutboxMessage): SlackMessagePayload | null => {
    const read = readStoredSlackMessagePayload(message.schemaVersion, {
      payloadJson: message.payload,
    });
    return read.success ? read.value : null;
  };

  const onSent = async (
    message: OutboxMessage,
    result: SlackMessageResult,
    tx: DbExecutor,
  ): Promise<void> => {
    const payload = payloadOf(message);
    if (!payload) return;
    const deps = getDeps();
    deps.analytics.capture(
      payload.installationId,
      AnalyticsEvents.SlackReplySent,
      { kind: payload.kind, attempts: message.attempts },
    );
    if (payload.kind !== "ack") return;
    const installation = isUuidV7(payload.installationId)
      ? await deps.slackInstallationRepo.findById(payload.installationId, tx)
      : null;
    if (!installation) return;
    await deps.slackThreadRepo.setAckTs(
      threadKeyOf(installation, payload),
      result.ts,
      tx,
    );
  };

  const onGaveUp = async (
    message: OutboxMessage,
    error: { code: string },
    tx: DbExecutor,
  ): Promise<void> => {
    const payload = payloadOf(message);
    if (!payload) return;
    const code = error.code as SlackApiErrorCode;
    const authLost = SLACK_AUTH_LOST_CODES.some((lost) => lost === code);
    const channelRefused = SLACK_CHANNEL_ERROR_CODES.includes(code);
    if (!authLost && !channelRefused) return;
    const deps = getDeps();
    const installation = isUuidV7(payload.installationId)
      ? await deps.slackInstallationRepo.findById(payload.installationId, tx)
      : null;
    if (!installation) return;
    if (authLost) {
      await revokeSlackInstallation(
        installation,
        deps.timeProvider.now(),
        deps,
        tx,
      );
      return;
    }
    const integration = await deps.projectIntegrationRepo.findSlackByChannel(
      installation.teamId,
      payload.channelId,
      tx,
    );
    if (!integration) return;
    const channel =
      integration.scope.channels.find(
        (each) => each.channelId === payload.channelId,
      )?.name ?? payload.channelId;
    await deps.projectIntegrationRepo.save(
      integration.withLastError(
        describeChannelError(code, channel),
        deps.timeProvider.now(),
      ),
      tx,
    );
  };

  return {
    topic: SLACK_MESSAGE_TOPIC,
    schemaVersion: 1,
    payload: readStoredSlackMessagePayload,
    result: readStoredSlackMessageResult,
    policy: SLACK_MESSAGE_POLICY,
    send,
    onSent,
    onGaveUp,
  };
};
