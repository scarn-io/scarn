import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";
import {
  deferred,
  rowOf,
  setupOutboxDispatch as setup,
} from "./outbox-dispatch-harness";

describe("outbox dispatch", () => {
  concurrentTest("sends a message once and records the result", async () => {
    const { handler, enqueue, dispatch } = setup();
    const id = await enqueue("hi");

    const first = await dispatch();
    const second = await dispatch();

    expect(first).toMatchObject({ claimed: 1, sent: 1 });
    expect(second).toMatchObject({ claimed: 0, sent: 0 });
    expect(handler.sends).toEqual([
      { payload: { text: "hi" }, ctx: { messageId: id, attempt: 1 } },
    ]);
    expect(handler.sentCalls).toEqual([{ id, result: { echoed: "hi" } }]);
    expect(await rowOf(id)).toMatchObject({
      status: "sent",
      attempts: 1,
      claimedUntil: null,
      resultJson: { echoed: "hi" },
    });
  });

  concurrentTest("holds no transaction open while sending", async () => {
    const { handler, enqueue, dispatch } = setup();
    const id = await enqueue("hi");
    const seenDuringSend: string[] = [];
    handler.duringSend = async (_payload, ctx) => {
      const [locked] = await getDb()
        .select({ status: outboxMessages.status })
        .from(outboxMessages)
        .where(eq(outboxMessages.id, ctx.messageId))
        .for("update", { noWait: true });
      seenDuringSend.push(locked?.status ?? "missing");
    };

    await dispatch();

    expect(seenDuringSend).toEqual(["sending"]);
    expect((await rowOf(id)).status).toBe("sent");
  });

  concurrentTest("backs off a retry and sends on a later attempt", async () => {
    const { handler, clock, enqueue, dispatch } = setup();
    const id = await enqueue("hi");
    handler.respondWith({ kind: "retry", code: "busy" });

    expect(await dispatch()).toMatchObject({ claimed: 1, retrying: 1 });
    const retrying = await rowOf(id);
    expect(retrying).toMatchObject({
      status: "pending",
      attempts: 1,
      lastErrorCode: "busy",
    });
    const delay = retrying.nextAttemptAt.getTime() - clock.now().getTime();
    expect(delay).toBeGreaterThanOrEqual(8_000);
    expect(delay).toBeLessThanOrEqual(12_000);

    expect(await dispatch()).toMatchObject({ claimed: 0 });
    clock.advance(12_000);
    expect(await dispatch()).toMatchObject({ claimed: 1, sent: 1 });
    expect(await rowOf(id)).toMatchObject({ status: "sent", attempts: 2 });
    expect(handler.sends.map((send) => send.ctx.attempt)).toEqual([1, 2]);
  });

  concurrentTest("waits for a later retryAfter", async () => {
    const { handler, clock, enqueue, dispatch } = setup();
    const id = await enqueue("hi");
    handler.respondWith({
      kind: "retry",
      code: "rate_limited",
      retryAfterMs: 5 * 60_000,
    });

    await dispatch();
    expect((await rowOf(id)).nextAttemptAt).toEqual(
      new Date(clock.now().getTime() + 5 * 60_000),
    );
    clock.advance(4 * 60_000);
    expect(await dispatch()).toMatchObject({ claimed: 0 });
    clock.advance(60_000);
    expect(await dispatch()).toMatchObject({ sent: 1 });
  });

  concurrentTest(
    "gives up at maxAttempts and calls onGaveUp once",
    async () => {
      const { handler, clock, enqueue, dispatch } = setup({ maxAttempts: 2 });
      const id = await enqueue("hi");
      handler.respondWith(
        { kind: "retry", code: "busy" },
        { kind: "retry", code: "still_busy" },
      );

      await dispatch();
      clock.advance(12_000);
      expect(await dispatch()).toMatchObject({ failed: 1 });
      clock.advance(60 * 60_000);
      expect(await dispatch()).toMatchObject({ claimed: 0, recovered: 0 });

      expect(await rowOf(id)).toMatchObject({
        status: "failed",
        attempts: 2,
        lastErrorCode: "still_busy",
      });
      expect(handler.gaveUpCalls).toEqual([
        { id, error: { code: "still_busy", message: null } },
      ]);
    },
  );

  concurrentTest("gives up at expires_at and calls onGaveUp once", async () => {
    const { handler, clock, enqueue, dispatch } = setup({ maxAgeMs: 15_000 });
    const id = await enqueue("hi");
    handler.respondWith({ kind: "retry", code: "busy" });

    await dispatch();
    clock.advance(20_000);
    expect(await dispatch()).toMatchObject({
      claimed: 0,
      recovered: 1,
      failed: 1,
    });
    expect(await dispatch()).toMatchObject({ recovered: 0 });

    expect(handler.sends).toHaveLength(1);
    expect((await rowOf(id)).status).toBe("failed");
    expect(handler.gaveUpCalls).toEqual([
      { id, error: { code: "expired", message: null } },
    ]);
  });

  concurrentTest("records permanent failures and cancellations", async () => {
    const { handler, enqueue, dispatch } = setup();
    const failedId = await enqueue("a");
    handler.respondWith({ kind: "failed", code: "channel_not_found" });
    await dispatch();
    const cancelledId = await enqueue("b");
    handler.respondWith({ kind: "cancelled", reason: "integration removed" });
    await dispatch();

    expect(await rowOf(failedId)).toMatchObject({
      status: "failed",
      lastErrorCode: "channel_not_found",
    });
    expect(await rowOf(cancelledId)).toMatchObject({
      status: "cancelled",
      lastErrorCode: "cancelled",
      lastErrorMessage: "integration removed",
    });
    expect(handler.gaveUpCalls.map((call) => call.id)).toEqual([failedId]);
  });

  concurrentTest(
    "sends each message exactly once with two dispatchers at once",
    async () => {
      const { handler, enqueue, createOutbox } = setup({ concurrency: 3 });
      const ids = await Promise.all(
        Array.from({ length: 12 }, (_, index) => enqueue(`m${String(index)}`)),
      );
      const gate = deferred();
      let sending = 0;
      handler.duringSend = async () => {
        sending += 1;
        if (sending >= 2) gate.resolve();
        await gate.promise;
      };
      const [left, right] = [createOutbox(), createOutbox()];

      const results = await Promise.all([
        left.dispatch({ limit: 50, budgetMs: 30_000 }),
        right.dispatch({ limit: 50, budgetMs: 30_000 }),
      ]);

      expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(12);
      const sentIds = handler.sends.map((send) => send.ctx.messageId);
      expect(new Set(sentIds).size).toBe(12);
      expect(sentIds).toHaveLength(12);
      for (const id of ids) {
        expect(await rowOf(id)).toMatchObject({ status: "sent", attempts: 1 });
      }
    },
  );

  concurrentTest("runs at most policy.concurrency sends at once", async () => {
    const { handler, enqueue, dispatch } = setup({ concurrency: 2 });
    await Promise.all(
      Array.from({ length: 6 }, (_, index) => enqueue(`m${String(index)}`)),
    );
    let inFlight = 0;
    let maxInFlight = 0;
    handler.duringSend = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight -= 1;
    };

    expect(await dispatch()).toMatchObject({ sent: 6 });
    expect(maxInFlight).toBe(2);
  });

  concurrentTest(
    "sends a second message on the same key only after the first, even while the first retries",
    async () => {
      const { handler, clock, enqueue, dispatch } = setup();
      const thread = `thread-${createUuidV7()}`;
      const first = await enqueue("on it", thread);
      clock.advance(1);
      const second = await enqueue("done", thread);
      const other = await enqueue("elsewhere", `thread-${createUuidV7()}`);
      handler.respondWith({ kind: "retry", code: "busy" });

      expect(await dispatch()).toMatchObject({ claimed: 2 });
      expect((await rowOf(second)).status).toBe("pending");
      expect((await rowOf(other)).status).toBe("sent");

      clock.advance(5_000);
      expect(await dispatch()).toMatchObject({ claimed: 0 });

      clock.advance(10_000);
      expect(await dispatch()).toMatchObject({ claimed: 2, sent: 2 });
      expect(handler.sends.map((send) => send.payload.text)).toEqual([
        "on it",
        "elsewhere",
        "on it",
        "done",
      ]);
      expect((await rowOf(first)).sentAt?.getTime()).toBeLessThanOrEqual(
        (await rowOf(second)).sentAt?.getTime() ?? 0,
      );
    },
  );

  concurrentTest("retries and logs a handler that throws", async () => {
    const { handler, clock, lines, enqueue, dispatch } = setup();
    const id = await enqueue("hi");
    handler.respondWith(new Error("socket hang up"));

    expect(await dispatch()).toMatchObject({ retrying: 1 });
    expect(await rowOf(id)).toMatchObject({
      status: "pending",
      lastErrorCode: "handler_error",
      lastErrorMessage: "socket hang up",
    });
    expect(
      lines.filter(
        (line) => line.msg === "outbox handler threw" && line["id"] === id,
      ),
    ).toHaveLength(1);

    clock.advance(12_000);
    expect(await dispatch()).toMatchObject({ sent: 1 });
  });

  concurrentTest("dispatches only the given ids", async () => {
    const { outbox, enqueue } = setup();
    const kicked = await enqueue("kicked");
    const left = await enqueue("left");

    expect(
      await outbox.dispatch({ ids: [kicked], limit: 50, budgetMs: 30_000 }),
    ).toMatchObject({ claimed: 1, sent: 1 });
    expect((await rowOf(kicked)).status).toBe("sent");
    expect((await rowOf(left)).status).toBe("pending");
  });

  concurrentTest(
    "a sweep logs the pending backlog per topic and its counts",
    async () => {
      const { topic, clock, lines, outbox, enqueue, dispatch } = setup();
      const kicked = await enqueue("first");
      clock.advance(60_000);
      await enqueue("second");

      await outbox.dispatch({ ids: [kicked], limit: 50, budgetMs: 30_000 });
      expect(
        lines.filter(
          (line) =>
            line.msg === "outbox pending" || line.msg === "outbox sweep",
        ),
      ).toHaveLength(0);

      clock.advance(60_000);
      await dispatch();

      const pending = lines.filter(
        (line) => line.msg === "outbox pending" && line["topic"] === topic,
      );
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        pending: 1,
        due: 1,
        oldestPendingAgeMs: 60_000,
      });
      const sweeps = lines.filter((line) => line.msg === "outbox sweep");
      expect(sweeps).toHaveLength(1);
      expect(sweeps[0]).toMatchObject({ claimed: 1, sent: 1 });
    },
  );

  concurrentTest(
    "leaves messages of topics it doesn't handle alone",
    async () => {
      const { enqueue } = setup();
      const id = await enqueue("hi");
      const { dispatch } = setup();

      await dispatch();

      expect((await rowOf(id)).status).toBe("pending");
    },
  );
});
