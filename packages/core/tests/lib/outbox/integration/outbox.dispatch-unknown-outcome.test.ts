import { describe, expect } from "bun:test";
import type { OutboxPolicy } from "@/lib/outbox/outbox-handler";
import { concurrentTest } from "tests/utils";
import { rowOf, setupOutboxDispatch as setup } from "./outbox-dispatch-harness";

describe("outbox dispatch of an unknown outcome", () => {
  concurrentTest("fails at once with retryOnUnknownOutcome never", async () => {
    const { handler, enqueue, dispatch } = setup({
      retryOnUnknownOutcome: "never",
    });
    const id = await enqueue("hi");
    handler.respondWith({ kind: "unknown", code: "timeout" });

    expect(await dispatch()).toMatchObject({ failed: 1 });
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      lastErrorCode: "unknown_outcome",
      lastErrorMessage: "timeout",
    });
    expect(handler.gaveUpCalls).toHaveLength(1);
  });

  concurrentTest("retries one time with once", async () => {
    const { handler, clock, enqueue, dispatch } = setup({
      retryOnUnknownOutcome: "once",
    });
    const id = await enqueue("hi");
    handler.respondWith(
      { kind: "unknown", code: "timeout" },
      { kind: "unknown", code: "timeout" },
    );

    expect(await dispatch()).toMatchObject({ retrying: 1 });
    expect(await rowOf(id)).toMatchObject({
      status: "pending",
      lastErrorCode: "unknown_outcome",
    });
    clock.advance(12_000);
    expect(await dispatch()).toMatchObject({ failed: 1 });
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      attempts: 2,
      lastErrorCode: "unknown_outcome",
    });
    expect(handler.gaveUpCalls).toHaveLength(1);
  });

  concurrentTest("keeps retrying with always", async () => {
    const { handler, clock, enqueue, dispatch } = setup({
      retryOnUnknownOutcome: "always",
    });
    const id = await enqueue("hi");
    handler.respondWith(
      { kind: "unknown", code: "timeout" },
      { kind: "unknown", code: "timeout" },
      { kind: "unknown", code: "timeout" },
    );

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(await dispatch()).toMatchObject({ retrying: 1 });
      clock.advance(3 * 60_000);
    }
    expect(await dispatch()).toMatchObject({ sent: 1 });
    expect(await rowOf(id)).toMatchObject({ status: "sent", attempts: 4 });
    expect(handler.gaveUpCalls).toHaveLength(0);
  });

  const expireLeaseMidSend = async (
    retryOnUnknownOutcome: OutboxPolicy["retryOnUnknownOutcome"],
  ) => {
    const context = setup({ retryOnUnknownOutcome, leaseForMs: 60_000 });
    const { handler, clock, enqueue, createOutbox } = context;
    const id = await enqueue("hi");
    const sweeper = createOutbox();
    let sweep: unknown = null;
    handler.duringSend = async () => {
      handler.duringSend = null;
      clock.advance(61_000);
      sweep = await sweeper.dispatch({ limit: 50, budgetMs: 30_000 });
    };

    const late = await context.dispatch();

    return { ...context, id, late, sweep };
  };

  concurrentTest(
    "is recorded when a lease expires mid-send, and the late send is not",
    async () => {
      const { handler, id, late, sweep, clock, dispatch } =
        await expireLeaseMidSend("once");

      expect(sweep).toMatchObject({ recovered: 1, retrying: 1 });
      expect(late).toMatchObject({ claimed: 1, lost: 1, sent: 0 });
      expect(await rowOf(id)).toMatchObject({
        status: "pending",
        attempts: 1,
        lastErrorCode: "unknown_outcome",
        lastErrorMessage: "lease_expired",
        resultJson: null,
      });
      expect(handler.sentCalls).toHaveLength(0);

      clock.advance(12_000);
      expect(await dispatch()).toMatchObject({ sent: 1 });
      expect(await rowOf(id)).toMatchObject({ status: "sent", attempts: 2 });
    },
  );

  concurrentTest("fails an expired lease with never", async () => {
    const { handler, id, late, sweep } = await expireLeaseMidSend("never");

    expect(sweep).toMatchObject({ recovered: 1, failed: 1 });
    expect(late).toMatchObject({ lost: 1 });
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      lastErrorCode: "unknown_outcome",
    });
    expect(handler.gaveUpCalls).toHaveLength(1);
  });

  concurrentTest("retries an expired lease with always", async () => {
    const { id, sweep } = await expireLeaseMidSend("always");

    expect(sweep).toMatchObject({ recovered: 1, retrying: 1 });
    expect((await rowOf(id)).status).toBe("pending");
  });
});
