import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { InvariantViolationError } from "@/lib/errors";
import { runWithOutboxKickCollector } from "@/lib/outbox/outbox-kick-collector";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createTestOutboxRegistry,
  TEST_ECHO_TOPIC,
} from "tests/support/outbox-test-echo-topic";

const now = new Date("2026-12-04T12:00:00.000Z");

const createOutbox = () => {
  const { registry } = createTestOutboxRegistry({ maxAgeMs: 60 * 60_000 });
  return createAppContext({
    outboxHandlerRegistry: registry,
    timeProvider: fixedTimeProvider(now),
  }).outbox;
};

const uniqueKey = () => `echo:${createUuidV7()}`;

const rowsFor = (dedupeKey: string) =>
  getDb()
    .select()
    .from(outboxMessages)
    .where(
      and(
        eq(outboxMessages.topic, TEST_ECHO_TOPIC),
        eq(outboxMessages.dedupeKey, dedupeKey),
      ),
    );

class Rollback extends Error {}

const captureError = async (attempt: Promise<unknown>): Promise<unknown> => {
  try {
    await attempt;
  } catch (caught: unknown) {
    return caught;
  }
  throw new Error("Expected the enqueue to throw, but it resolved");
};

describe("outbox enqueue", () => {
  concurrentTest(
    "stores one pending row in a committed transaction",
    async () => {
      const outbox = createOutbox();
      const dedupeKey = uniqueKey();

      const id = await getDb().transaction((tx) =>
        outbox.enqueue(tx, {
          topic: TEST_ECHO_TOPIC,
          dedupeKey,
          orderingKey: "thread-1",
          payload: { text: "hi" },
        }),
      );

      const rows = await rowsFor(dedupeKey);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id,
        status: "pending",
        attempts: 0,
        schemaVersion: 1,
        payloadJson: { text: "hi" },
        orderingKey: "thread-1",
        nextAttemptAt: now,
        expiresAt: new Date(now.getTime() + 60 * 60_000),
        createdAt: now,
      });
      const message = await outbox.repo.findById(id);
      expect(message?.payload).toEqual({ text: "hi" });
    },
  );

  concurrentTest("stores nothing when the transaction rolls back", async () => {
    const outbox = createOutbox();
    const dedupeKey = uniqueKey();

    const attempt = getDb().transaction(async (tx) => {
      await outbox.enqueue(tx, {
        topic: TEST_ECHO_TOPIC,
        dedupeKey,
        payload: { text: "hi" },
      });
      throw new Rollback();
    });

    expect(await captureError(attempt)).toBeInstanceOf(Rollback);
    expect(await rowsFor(dedupeKey)).toHaveLength(0);
  });

  concurrentTest("stores one row for the same dedupe key twice", async () => {
    const outbox = createOutbox();
    const dedupeKey = uniqueKey();
    const enqueue = (text: string) =>
      getDb().transaction((tx) =>
        outbox.enqueue(tx, {
          topic: TEST_ECHO_TOPIC,
          dedupeKey,
          payload: { text },
        }),
      );

    const firstId = await enqueue("first");
    const secondId = await enqueue("second");

    expect(secondId).toBe(firstId);
    const rows = await rowsFor(dedupeKey);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payloadJson).toEqual({ text: "first" });
  });

  concurrentTest("records only newly stored ids for the kick", async () => {
    const outbox = createOutbox();
    const dedupeKey = uniqueKey();

    const { firstId, kicked } = await runWithOutboxKickCollector(
      async (collector) => {
        const enqueueOnce = () =>
          getDb().transaction((tx) =>
            outbox.enqueue(tx, {
              topic: TEST_ECHO_TOPIC,
              dedupeKey,
              payload: { text: "hi" },
            }),
          );
        const id = await enqueueOnce();
        await enqueueOnce();
        return { firstId: id, kicked: collector.take() };
      },
    );

    expect(kicked).toEqual([firstId]);
  });

  concurrentTest("refuses an unknown topic", async () => {
    const outbox = createOutbox();
    const dedupeKey = uniqueKey();

    const attempt = getDb().transaction((tx) =>
      outbox.enqueue(tx, {
        topic: "unknown.topic",
        dedupeKey,
        payload: { text: "hi" },
      }),
    );

    const error = await captureError(attempt);
    expect(error).toBeInstanceOf(InvariantViolationError);
    expect(error).toMatchObject({ code: "OUTBOX_TOPIC_UNKNOWN" });
  });

  concurrentTest("refuses a payload the topic's reader rejects", async () => {
    const outbox = createOutbox();
    const dedupeKey = uniqueKey();

    const attempt = getDb().transaction((tx) =>
      outbox.enqueue(tx, {
        topic: TEST_ECHO_TOPIC,
        dedupeKey,
        payload: { text: 42 },
      }),
    );

    expect(await captureError(attempt)).toMatchObject({
      code: "OUTBOX_PAYLOAD_INVALID",
    });
    expect(await rowsFor(dedupeKey)).toHaveLength(0);
  });

  concurrentTest("registers the production topics", () => {
    expect(createAppContext().outbox.registry.topics()).toEqual([
      "slack.message",
      "event-owner.wakeup",
      "conversation-turn.wakeup",
      "group-slot.wakeup",
      "project-file.content-index",
    ]);
  });
});
