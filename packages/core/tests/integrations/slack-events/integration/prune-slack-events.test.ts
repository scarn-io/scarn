/**
 * The daily Slack prune (Phase 9 of `docs/plans/slack-integration.md`)
 * against real Postgres: inbound events past 30 days and expired install
 * nonces go, recent ones stay.
 *
 * The prune deletes across every workspace while other test files write
 * events and nonces, so the clock sits in 1990: only rows dated before that
 * are old enough to prune, and only this file writes those.
 */
import { describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { slackInboundEvents, slackInstallStateNonces } from "@/lib/db/schema";
import { pruneSlackEvents } from "@/integrations/slack-events/application/prune-slack-events";
import { DrizzleSlackInboundEventRepo } from "@/integrations/slack-events/infra/drizzle-slack-inbound-event-repo";
import { DrizzleSlackInstallStateNonceStore } from "@/integrations/slack-installation/infra/drizzle-slack-installation-repo";
import { fixedTimeProvider } from "tests/utils";

const NOW = new Date("1990-01-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

const seedEvent = async (
  receivedAgoDays: number,
  status: "received" | "ignored" | "started",
) => {
  const eventId = `EvPrune${createUuidV7()}`;
  await getDb()
    .insert(slackInboundEvents)
    .values({
      id: createUuidV7(),
      eventId,
      teamId: "TPRUNE",
      slackUserId: null,
      type: "app_mention",
      schemaVersion: 1,
      payloadJson: { type: "app_mention" },
      status,
      receivedAt: daysAgo(receivedAgoDays),
      processedAt: status === "received" ? null : daysAgo(receivedAgoDays),
    });
  return eventId;
};

const seedNonce = async (expiresAgoDays: number) => {
  const nonce = `prune-${createUuidV7()}`;
  await getDb()
    .insert(slackInstallStateNonces)
    .values({ nonce, expiresAt: daysAgo(expiresAgoDays) });
  return nonce;
};

describe("Slack events prune", () => {
  test("deletes events past 30 days and expired nonces, keeps the rest", async () => {
    const oldEvents = [
      await seedEvent(31, "started"),
      await seedEvent(45, "ignored"),
      await seedEvent(60, "received"),
    ];
    const recentEvents = [
      await seedEvent(29, "started"),
      await seedEvent(1, "received"),
    ];
    const expiredNonces = [await seedNonce(1), await seedNonce(0.01)];
    const liveNonce = await seedNonce(-0.01);

    const result = await pruneSlackEvents({
      slackInboundEventRepo: new DrizzleSlackInboundEventRepo(),
      slackInstallStateNonces: new DrizzleSlackInstallStateNonceStore(),
      timeProvider: fixedTimeProvider(NOW),
      batchSize: 2,
    });

    expect(result.events).toBeGreaterThanOrEqual(3);
    expect(result.nonces).toBeGreaterThanOrEqual(2);
    expect(result.batches).toBeGreaterThanOrEqual(3);
    const events = await getDb()
      .select({ eventId: slackInboundEvents.eventId })
      .from(slackInboundEvents)
      .where(
        inArray(slackInboundEvents.eventId, [...oldEvents, ...recentEvents]),
      );
    expect(events.map((row) => row.eventId).sort()).toEqual(
      [...recentEvents].sort(),
    );
    const nonces = await getDb()
      .select({ nonce: slackInstallStateNonces.nonce })
      .from(slackInstallStateNonces)
      .where(
        inArray(slackInstallStateNonces.nonce, [...expiredNonces, liveNonce]),
      );
    expect(nonces.map((row) => row.nonce)).toEqual([liveNonce]);

    expect(
      await pruneSlackEvents({
        slackInboundEventRepo: new DrizzleSlackInboundEventRepo(),
        slackInstallStateNonces: new DrizzleSlackInstallStateNonceStore(),
        timeProvider: fixedTimeProvider(NOW),
      }),
    ).toEqual({ events: 0, nonces: 0, batches: 0 });
  });
});
