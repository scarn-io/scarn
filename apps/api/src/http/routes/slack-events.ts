import { Elysia } from "elysia";
import { getSlackAppConfig } from "@scarn/identity";
import type { AppContext } from "@scarn/core/lib/di";
import { getDb } from "@scarn/core/lib/db";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import { scheduleBackgroundTask } from "@scarn/core/lib/background-tasks";
import { CoreError } from "@scarn/core/lib/errors";
import { receiveInboundEvent } from "@scarn/core/integrations/inbound-events/application/receive-inbound-event";
import { createSlackEventReceiveAdapter } from "@scarn/core/integrations/slack-events/application/slack-event-receive-adapter";
import {
  processSlackEvent,
  type ProcessSlackEventDeps,
} from "@scarn/core/integrations/slack-events/application/process-slack-event";
import type { SlackAppCredentials } from "@scarn/core/integrations/slack-installation/domain/slack-app-scopes";

export const SLACK_EVENT_MAX_BODY_BYTES = 256 * 1024;

const slackApp = (appContext: AppContext): SlackAppCredentials | null =>
  appContext.slackAppConfig ? appContext.slackAppConfig() : getSlackAppConfig();

/** Throws 404 unless the Slack app is configured, like every Slack route. */
export const requireSlackSigningSecret = (appContext: AppContext): string => {
  const config = slackApp(appContext);
  if (!config) {
    throw new CoreError({
      code: "NOT_FOUND",
      message: "Not found",
      status: 404,
    });
  }
  return config.signingSecret;
};

const transaction = <T>(run: (tx: DbTransaction) => Promise<T>): Promise<T> =>
  getDb().transaction(run);

export const slackEventProcessingDeps = (
  appContext: AppContext,
): ProcessSlackEventDeps => ({
  inboundEventRepo: appContext.inboundEventRepo,
  slackInstallationRepo: appContext.slackInstallationRepo,
  projectIntegrationRepo: appContext.projectIntegrationRepo,
  automation: {
    automationRepo: appContext.automationRepo,
    automationEventRuleRepo: appContext.automationEventRuleRepo,
    fireRule: appContext,
  },
  transaction,
  outbox: appContext.outbox,
  workSignal: appContext.workSignal,
  timeProvider: appContext.timeProvider,
  analytics: appContext.analytics,
  logger: appContext.logger,
});

const isJson = (contentType: string | null): boolean =>
  contentType?.split(";")[0]?.trim().toLowerCase() === "application/json";

const error = (status: number, code: string): Response =>
  Response.json({ error: code }, { status });

const readBoundedBody = async (request: Request): Promise<string | null> => {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > SLACK_EVENT_MAX_BODY_BYTES) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > SLACK_EVENT_MAX_BODY_BYTES) return null;
  return new TextDecoder().decode(bytes);
};

/**
 * Slack's Events API request URL (Phase 4 of
 * `docs/plans/slack-integration.md`). Checks size and content type, then the
 * `v0` signature (401, nothing stored), answers the URL handshake, and
 * stores an event callback in `inbound_events` before answering 200.
 * A retried delivery (same `event_id`) answers 200 and stores nothing.
 * Processing runs after the response (`scheduleBackgroundTask`), so Slack's
 * 3-second limit never waits on it; the sweep picks up events whose
 * background task was lost. 404 when Slack isn't configured.
 */
export const createSlackEventsRoutes = (appContext: AppContext) =>
  new Elysia().post(
    "/integrations/slack/events",
    {
      parse: "none",
      detail: {
        operationId: "receiveSlackEvent",
        tags: ["SlackIntegrations"],
        description:
          "Slack's Events API request URL, signed with the app's signing secret (`X-Slack-Signature`, `X-Slack-Request-Timestamp`). Answers the `url_verification` handshake and stores `event_callback`s, processing them after the response. 401 on a bad or stale signature; 413 over 256 KiB; 415 unless JSON; 404 when Slack isn't configured.",
      },
    },
    async ({ request }) => {
      const signingSecret = requireSlackSigningSecret(appContext);
      const rawBody = await readBoundedBody(request);
      if (rawBody === null) return error(413, "payload_too_large");
      if (!isJson(request.headers.get("content-type"))) {
        return error(415, "unsupported_media_type");
      }

      const received = await receiveInboundEvent(
        {
          rawBody,
          timestampHeader: request.headers.get("x-slack-request-timestamp"),
          signatureHeader: request.headers.get("x-slack-signature"),
        },
        {
          adapter: createSlackEventReceiveAdapter({
            signingSecret,
            timeProvider: appContext.timeProvider,
          }),
          inboundEventRepo: appContext.inboundEventRepo,
          timeProvider: appContext.timeProvider,
        },
      );
      if (received.outcome === "reply") return received.reply;
      if (received.outcome === "duplicate") {
        appContext.logger.info(
          {
            teamId: received.event.teamId,
            eventId: received.event.eventId,
            outcome: "duplicate",
            retryNum: request.headers.get("x-slack-retry-num"),
            retryReason: request.headers.get("x-slack-retry-reason"),
          },
          "slack event duplicate",
        );
        return { ok: true };
      }

      scheduleBackgroundTask(
        processSlackEvent(received.id, slackEventProcessingDeps(appContext)),
        appContext.logger,
      );
      return { ok: true };
    },
  );
