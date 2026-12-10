import { afterAll, describe, expect } from "bun:test";
import { inArray } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import type { OutboxMessageStatus } from "@/lib/outbox/outbox-message";
import { pruneOutbox } from "@/lib/outbox/prune-outbox";
import { DrizzleOutboxRepo } from "@/lib/outbox/drizzle-outbox-repo";
import { OutboxHandlerRegistry } from "@/lib/outbox/outbox-handler-registry";
import { fixedTimeProvider, serialTest } from "tests/utils";

/**
 * The daily outbox prune (decision 13) against real Postgres.
 *
 * The prune deletes across every topic, and other test files write outbox
 * rows at the same time. So the clock sits in 1990: only rows dated weeks
 * before that are old enough to prune, and only this file writes those.
 * Assertions read this file's own rows.
 */
describe("outbox prune", () => {
  const NOW = new Date("1990-01-01T12:00:00.000Z");
  const DAY_MS = 24 * 60 * 60 * 1_000;
  const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
  const topic = `test.prune.${createUuidV7()}`;
  const seeded: UuidV7[] = [];

  const seed = async (
    status: OutboxMessageStatus,
    { age, sentAge }: { age: number; sentAge?: number },
  ): Promise<UuidV7> => {
    const id = createUuidV7();
    const at = daysAgo(age);
    await getDb()
      .insert(outboxMessages)
      .values({
        id,
        topic,
        projectId: null,
        schemaVersion: 1,
        payloadJson: { text: "old" },
        dedupeKey: id,
        orderingKey: null,
        status,
        attempts: status === "pending" ? 0 : 1,
        nextAttemptAt: at,
        claimedUntil: status === "sending" ? at : null,
        expiresAt: new Date(at.getTime() + DAY_MS),
        createdAt: at,
        sentAt: sentAge === undefined ? null : daysAgo(sentAge),
      });
    seeded.push(id);
    return id;
  };

  const remaining = async (ids: UuidV7[]) =>
    new Set(
      (
        await getDb()
          .select({ id: outboxMessages.id })
          .from(outboxMessages)
          .where(inArray(outboxMessages.id, ids))
      ).map((row) => row.id),
    );

  afterAll(async () => {
    if (seeded.length > 0) {
      await getDb()
        .delete(outboxMessages)
        .where(inArray(outboxMessages.id, seeded));
    }
  });

  serialTest(
    "deletes old sent, cancelled and failed messages only",
    async () => {
      const oldSent = await seed("sent", { age: 40, sentAge: 8 });
      const recentlySent = await seed("sent", { age: 40, sentAge: 6 });
      const oldCancelled = await seed("cancelled", { age: 8 });
      const recentCancelled = await seed("cancelled", { age: 6 });
      const oldFailed = await seed("failed", { age: 31 });
      const recentFailed = await seed("failed", { age: 20 });
      const oldPending = await seed("pending", { age: 400 });
      const oldSending = await seed("sending", { age: 400 });

      const outbox = createAppContext({
        timeProvider: fixedTimeProvider(NOW),
      }).outbox;
      const result = await outbox.prune();

      expect(result.sent).toBeGreaterThanOrEqual(1);
      expect(result.cancelled).toBeGreaterThanOrEqual(1);
      expect(result.failed).toBeGreaterThanOrEqual(1);
      const left = await remaining([
        oldSent,
        recentlySent,
        oldCancelled,
        recentCancelled,
        oldFailed,
        recentFailed,
        oldPending,
        oldSending,
      ]);
      expect(left).toEqual(
        new Set([
          recentlySent,
          recentCancelled,
          recentFailed,
          oldPending,
          oldSending,
        ]),
      );

      const again = await outbox.prune();
      expect(again).toEqual({ sent: 0, cancelled: 0, failed: 0, batches: 0 });
    },
  );

  serialTest("deletes a backlog in bounded batches", async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) {
      ids.push(await seed("sent", { age: 10, sentAge: 10 }));
    }
    const deps = {
      repo: new DrizzleOutboxRepo(new OutboxHandlerRegistry()),
      timeProvider: fixedTimeProvider(NOW),
      batchSize: 2,
    };

    const capped = await pruneOutbox({ ...deps, maxBatches: 1 });
    expect(capped).toMatchObject({ sent: 2, batches: 1 });
    expect((await remaining(ids)).size).toBe(3);

    const rest = await pruneOutbox(deps);
    expect(rest).toMatchObject({ sent: 3, batches: 2 });
    expect((await remaining(ids)).size).toBe(0);
  });
});
