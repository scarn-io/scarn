import { createApp } from "@scarn/api/app";
import { eq } from "drizzle-orm";
import { runWithBackgroundTaskHost } from "@/lib/background-tasks";
import { getDb } from "@/lib/db";
import { RecordingAnalytics } from "@/lib/analytics/recording-analytics";
import { inboundEvents, inboundEventDispatches } from "@/lib/db/schema";
import { createAppContext, type CreateAppContextOverrides } from "@/lib/di";
import { signSlackRequest } from "@/integrations/slack-events/domain/verify-slack-signature";
import { SlackInboundEventTestRepo } from "tests/integrations/support/slack-inbound-event-repo";
import { FetchSlackWebApi } from "@/integrations/slack-api/infra/slack-web-api";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";
import type { SlackEventOutcome } from "@/integrations/slack-events/domain/slack-inbound-event";
import {
  FAKE_SLACK_CLIENT_ID,
  FAKE_SLACK_CLIENT_SECRET,
  FAKE_SLACK_SIGNING_SECRET,
  FakeSlack,
} from "tests/integrations/support/fake-slack";

export const SWEEP_SECRET = "test-slack-events-sweep-token-0123456789abcdef";

const uniqueId = (prefix: string): string =>
  `${prefix}${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;

export type SlackEventInput = {
  eventId?: string;
  teamId: string;
  event: Record<string, unknown>;
};

/**
 * An API app with its own `FakeSlack` (its Web API too), driven through
 * `app.handle` the way Slack calls the events route: signed with the test
 * signing secret. After-response work is kept so a test can wait for it
 * ({@link settle}) or check that the response did not.
 */
export const createSlackEventsHarness = (
  options: {
    configured?: boolean;
    slackMentionHandler?: {
      handle(
        ...args: Parameters<
          NonNullable<
            CreateAppContextOverrides["slackMentionHandler"]
          >["prepare"]
        >
      ): Promise<SlackEventOutcome>;
    };
    slackApiTimeoutMs?: number;
    objectStore?: CreateAppContextOverrides["objectStore"];
  } = {},
) => {
  const slack = new FakeSlack().start();
  slack.teamId = uniqueId("T");
  const clock = { offsetMs: 0 };
  const analytics = new RecordingAnalytics();
  const appContext = createAppContext({
    analytics,
    timeProvider: {
      now: () => new Date(Date.now() + clock.offsetMs),
      nowIso: () => new Date(Date.now() + clock.offsetMs).toISOString(),
    },
    slackAppConfig: () =>
      options.configured === false
        ? null
        : {
            clientId: FAKE_SLACK_CLIENT_ID,
            clientSecret: FAKE_SLACK_CLIENT_SECRET,
            signingSecret: FAKE_SLACK_SIGNING_SECRET,
          },
    slackWebApi: new FetchSlackWebApi({
      baseUrl: slack.baseUrl,
      ...(options.slackApiTimeoutMs === undefined
        ? {}
        : { timeoutMs: options.slackApiTimeoutMs }),
    }),
    ...(options.slackMentionHandler
      ? {
          slackMentionHandler: {
            prepare: (input) =>
              Promise.resolve({
                selected: null,
                alsoMatched: [],
                execute: (tx) => {
                  if (!options.slackMentionHandler)
                    throw new Error("Missing test handler");
                  return options.slackMentionHandler.handle(input, tx);
                },
              }),
          },
        }
      : {}),
    ...(options.objectStore === undefined
      ? {}
      : { objectStore: options.objectStore }),
  });
  const app = createApp(appContext);
  const backgroundTasks: Promise<unknown>[] = [];

  const handle = (request: Request) =>
    runWithBackgroundTaskHost(
      { waitUntil: (task) => backgroundTasks.push(task) },
      () => app.handle(request),
    );

  const settle = async () => {
    while (backgroundTasks.length > 0) {
      await Promise.allSettled(backgroundTasks.splice(0));
    }
  };

  const postRaw = (
    body: string,
    headers: Record<string, string> = {},
    signing: { secret?: string; timestamp?: number } = {},
  ) => {
    const timestamp = signing.timestamp ?? Math.floor(Date.now() / 1000);
    return handle(
      new Request("http://localhost/api/integrations/slack/events", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-slack-request-timestamp": String(timestamp),
          "x-slack-signature": signSlackRequest({
            rawBody: body,
            timestamp,
            signingSecret: signing.secret ?? FAKE_SLACK_SIGNING_SECRET,
          }),
          ...headers,
        },
        body,
      }),
    );
  };

  const eventBody = (input: SlackEventInput & { eventId: string }) =>
    JSON.stringify({
      token: "deprecated-verification-token",
      team_id: input.teamId,
      api_app_id: "A0SCARN",
      type: "event_callback",
      event_id: input.eventId,
      event_time: Math.floor(Date.now() / 1000),
      event: input.event,
    });

  /** Posts a signed `event_callback`; returns the response and its event id. */
  const postEvent = async (
    input: SlackEventInput,
    headers: Record<string, string> = {},
  ) => {
    const eventId = input.eventId ?? uniqueId("Ev");
    const response = await postRaw(eventBody({ ...input, eventId }), headers);
    return { response, eventId };
  };

  const mention = (overrides: Record<string, unknown> = {}) => ({
    type: "app_mention",
    channel: "C0GENERAL",
    ts: "1765300000.000100",
    text: "<@U0SCARN> what's failing?",
    user: uniqueId("U"),
    event_ts: "1765300000.000100",
    ...overrides,
  });

  const rows = async (eventId: string) => {
    const stored = await getDb()
      .select()
      .from(inboundEvents)
      .where(eq(inboundEvents.externalId, eventId));
    return Promise.all(
      stored.map(async (row) => {
        const event = await repo.findByEventId(eventId);
        if (!event) throw new Error("Expected the stored Slack event");
        const dispatches = await getDb()
          .select()
          .from(inboundEventDispatches)
          .where(eq(inboundEventDispatches.inboundEventId, row.id));
        const alsoMatched = dispatches
          .filter((d) => d.reason === "not_first_match")
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((d) => d.ruleKey);
        return {
          ...row,
          ...event,
          alsoMatched: alsoMatched.length ? alsoMatched : null,
        };
      }),
    );
  };

  const repo = new SlackInboundEventTestRepo();

  const sweep = (
    headers: Record<string, string> = {
      authorization: `Bearer ${SWEEP_SECRET}`,
    },
  ) =>
    handle(
      new Request(
        "http://localhost/api/internal/integrations/slack/events/sweep",
        { method: "POST", headers },
      ),
    );

  /** The workspace's active installation, with the fake bot token sealed so it can be read. */
  const install = () =>
    seedSlackInstallation(slack.teamId, (target) =>
      appContext.slackBotTokens.seal(slack.botToken, target),
    );

  return {
    slack,
    clock,
    analytics,
    appContext,
    app,
    install,
    postRaw,
    postEvent,
    eventBody,
    mention,
    rows,
    repo,
    sweep,
    settle,
    uniqueId,
    stop: async () => {
      await slack.stop();
      await settle();
    },
  };
};

export type SlackEventsHarness = ReturnType<typeof createSlackEventsHarness>;
