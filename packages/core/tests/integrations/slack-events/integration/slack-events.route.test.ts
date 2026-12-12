import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { FetchSlackWebApi } from "@/integrations/slack-api/infra/slack-web-api";
import { receiveSlackInboundEvent } from "@/integrations/slack-events/domain/slack-inbound-event";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";
import { FAKE_SLACK_BOT_USER_ID } from "tests/integrations/support/fake-slack";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { inboundEvents, inboundEventDispatches } from "@/lib/db/schema";
import {
  createSlackEventsHarness,
  SWEEP_SECRET,
  type SlackEventsHarness,
} from "./slack-events-test-support";

let originalSweepSecret: string | undefined;

beforeAll(() => {
  originalSweepSecret = process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"];
  process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"] = SWEEP_SECRET;
});

afterAll(() => {
  if (originalSweepSecret === undefined) {
    delete process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"];
  } else {
    process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"] = originalSweepSecret;
  }
});

describe("POST /integrations/slack/events", () => {
  let harness: SlackEventsHarness;

  afterEach(async () => {
    await harness.stop();
  });

  test("answers the URL verification handshake", async () => {
    harness = createSlackEventsHarness();
    const response = await harness.postRaw(
      JSON.stringify({
        token: "deprecated",
        challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P",
        type: "url_verification",
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      challenge: "3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P",
    });
  });

  test("rejects a bad signature, a stale timestamp, and stores nothing", async () => {
    harness = createSlackEventsHarness();
    const eventId = harness.uniqueId("Ev");
    const body = harness.eventBody({
      eventId,
      teamId: harness.slack.teamId,
      event: harness.mention(),
    });

    const wrongSecret = await harness.postRaw(body, {}, { secret: "nope" });
    const stale = await harness.postRaw(
      body,
      {},
      { timestamp: Math.floor(Date.now() / 1000) - 6 * 60 },
    );
    const unsigned = await harness.postRaw(body, { "x-slack-signature": "" });

    expect(wrongSecret.status).toBe(401);
    expect(stale.status).toBe(401);
    expect(unsigned.status).toBe(401);
    expect(await harness.rows(eventId)).toEqual([]);
  });

  test("rejects a body over 256 KiB and a non-JSON content type", async () => {
    harness = createSlackEventsHarness();
    const big = await harness.postRaw(
      JSON.stringify({
        type: "url_verification",
        challenge: "x".repeat(300_000),
      }),
    );
    const form = await harness.postRaw(
      JSON.stringify({ type: "url_verification", challenge: "c" }),
      { "content-type": "application/x-www-form-urlencoded" },
    );
    expect(big.status).toBe(413);
    expect(form.status).toBe(415);
  });

  test("answers 404 when Slack isn't configured", async () => {
    harness = createSlackEventsHarness({ configured: false });
    const { response } = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention(),
    });
    expect(response.status).toBe(404);
  });

  test("stores a retried delivery once and answers 200 both times", async () => {
    harness = createSlackEventsHarness();
    const input = {
      eventId: harness.uniqueId("Ev"),
      teamId: harness.slack.teamId,
      event: harness.mention(),
    };
    const first = await harness.postEvent(input);
    const retry = await harness.postEvent(input, {
      "x-slack-retry-num": "1",
      "x-slack-retry-reason": "http_timeout",
    });
    await harness.settle();

    expect(first.response.status).toBe(200);
    expect(retry.response.status).toBe(200);
    const rows = await harness.rows(input.eventId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.teamId).toBe(harness.slack.teamId);
    expect(rows[0]?.payloadJson).not.toHaveProperty("blocks");
  });

  test("ignores a mention from an unknown workspace", async () => {
    harness = createSlackEventsHarness();
    const { eventId } = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention(),
    });
    await harness.settle();

    const [row] = await harness.rows(eventId);
    expect(row?.status).toBe("ignored");
    expect(row?.reason).toBe("installation_inactive");
    expect(row?.processedAt).toBeInstanceOf(Date);
  });

  test("hands a mention to the mention handler", async () => {
    harness = createSlackEventsHarness();
    await seedSlackInstallation(harness.slack.teamId);
    const { eventId } = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention(),
    });
    await harness.settle();

    const [row] = await harness.rows(eventId);
    expect(row?.status).toBe("ignored");
    expect(row?.reason).toBe("no_matching_project");
    const [stored] = await getDb()
      .select()
      .from(inboundEvents)
      .where(eq(inboundEvents.externalId, eventId));
    expect(stored).toMatchObject({
      status: "processed",
      reason: "no_matching_project",
    });
    if (!stored) throw new Error("Expected stored event");
    expect(
      await getDb()
        .select()
        .from(inboundEventDispatches)
        .where(eq(inboundEventDispatches.inboundEventId, stored.id)),
    ).toHaveLength(0);
    expect(
      harness.analytics
        .callsFor(AnalyticsEvents.SlackMentionReceived)
        .map((call) => call.properties),
    ).toEqual([{ outcome: "rejected" }]);
  });

  test("ignores the bot's own message and any bot's message", async () => {
    let handled = 0;
    harness = createSlackEventsHarness({
      slackMentionHandler: {
        handle: () => {
          handled += 1;
          return Promise.resolve({
            status: "started",
            reason: null,
            taskId: null,
            pipelineRunId: null,
          });
        },
      },
    });
    await seedSlackInstallation(harness.slack.teamId);
    const own = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention({ user: FAKE_SLACK_BOT_USER_ID }),
    });
    const otherBot = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention({ bot_id: "B0OTHER" }),
    });
    await harness.settle();

    for (const { eventId } of [own, otherBot]) {
      const [row] = await harness.rows(eventId);
      expect(row?.status).toBe("ignored");
      expect(row?.reason).toBe("bot_message");
    }
    expect(handled).toBe(0);
  });

  test("records a lifecycle event with what it did to the installation", async () => {
    harness = createSlackEventsHarness();
    await seedSlackInstallation(harness.slack.teamId);
    const otherBot = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: { type: "tokens_revoked", tokens: { bot: ["U0OTHER"] } },
    });
    await harness.settle();
    const ours = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: { type: "tokens_revoked", tokens: { bot: ["U0SCARN"] } },
    });
    await harness.settle();
    const again = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: { type: "app_uninstalled" },
    });
    await harness.settle();

    const [otherRow] = await harness.rows(otherBot.eventId);
    expect(otherRow?.reason).toBe("bot_token_not_listed");
    const [row] = await harness.rows(ours.eventId);
    expect(row?.type).toBe("tokens_revoked");
    expect(row?.status).toBe("ignored");
    expect(row?.reason).toBe("tokens_revoked");
    expect(row?.payloadJson).toMatchObject({ revokedBotUserIds: ["U0SCARN"] });
    const [againRow] = await harness.rows(again.eventId);
    expect(againRow?.reason).toBe("already_revoked");
  });

  test("answers in under 500 ms while processing waits on a slow Slack", async () => {
    const slowSlackStarted = Promise.withResolvers<null>();
    harness = createSlackEventsHarness({
      slackMentionHandler: {
        handle: async () => {
          const api = new FetchSlackWebApi({
            baseUrl: harness.slack.baseUrl,
            timeoutMs: 5_000,
          });
          slowSlackStarted.resolve(null);
          await api.authTest(harness.slack.botToken);
          return {
            status: "started",
            reason: null,
            taskId: null,
            pipelineRunId: null,
          };
        },
      },
    });
    harness.slack.failNext("auth.test", { kind: "hang" });
    await seedSlackInstallation(harness.slack.teamId);

    const startedAt = performance.now();
    const { response, eventId } = await harness.postEvent({
      teamId: harness.slack.teamId,
      event: harness.mention(),
    });
    const elapsed = performance.now() - startedAt;
    await slowSlackStarted.promise;

    expect(response.status).toBe(200);
    expect(elapsed).toBeLessThan(500);
    const [row] = await harness.rows(eventId);
    expect(row?.status).toBe("received");

    await harness.stop();
    const [after] = await harness.rows(eventId);
    expect(after?.status).toBe("failed");
    expect(after?.reason).toBe("error");
  });
});

describe("POST /internal/integrations/slack/events/sweep", () => {
  let harness: SlackEventsHarness;

  afterEach(async () => {
    await harness.stop();
  });

  const storeLostEvent = async (receivedAgoMs: number) => {
    const event = receiveSlackInboundEvent({
      eventId: harness.uniqueId("Ev"),
      teamId: harness.slack.teamId,
      payload: {
        type: "app_mention",
        channel: "C0GENERAL",
        ts: "1765300000.000100",
        threadTs: null,
        text: "<@U0SCARN> hello",
        user: harness.uniqueId("U"),
        botId: null,
        eventTs: "1765300000.000100",
        revokedBotUserIds: null,
      },
      receivedAt: new Date(Date.now() - receivedAgoMs),
    });
    await harness.repo.insertIfNew(event);
    return event.eventId;
  };

  test("requires the sweep's bearer token", async () => {
    harness = createSlackEventsHarness();
    expect(
      (await harness.sweep({ authorization: "Bearer wrong" })).status,
    ).toBe(401);
    expect((await harness.sweep({})).status).toBe(401);
  });

  test("sweeps the shared inbox even when Slack isn't configured", async () => {
    harness = createSlackEventsHarness({ configured: false });
    expect((await harness.sweep()).status).toBe(200);
  });

  test("picks up an event whose background task was lost, once", async () => {
    let handled = 0;
    harness = createSlackEventsHarness({
      slackMentionHandler: {
        handle: ({ event }) => {
          if (event.teamId === harness.slack.teamId) handled += 1;
          return Promise.resolve({
            status: "started",
            reason: null,
            taskId: null,
            pipelineRunId: null,
          });
        },
      },
    });
    await seedSlackInstallation(harness.slack.teamId);
    const lost = await storeLostEvent(3 * 60 * 1000);
    const recent = await storeLostEvent(30 * 1000);

    const [first, second] = await Promise.all([
      harness.sweep(),
      harness.sweep(),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const [lostRow] = await harness.rows(lost);
    expect(lostRow?.status).toBe("ignored");
    const [recentRow] = await harness.rows(recent);
    expect(recentRow?.status).toBe("received");
    expect(handled).toBe(1);

    expect((await harness.sweep()).status).toBe(200);
    expect(handled).toBe(1);
  });
});
