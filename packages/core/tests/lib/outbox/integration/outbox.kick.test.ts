import { describe, expect } from "bun:test";
import { runWithBackgroundTaskHost } from "@/lib/background-tasks";
import { runWithOutboxKickCollector } from "@/lib/outbox/outbox-kick-collector";
import { drainOutbox } from "tests/support/drain-outbox";
import { concurrentTest } from "tests/utils";
import { rowOf, setupOutboxDispatch as setup } from "./outbox-dispatch-harness";

/** Runs `fn` the way an API entry point does, returning the tasks it scheduled. */
const inRequest = async <T>(fn: () => Promise<T>) => {
  const tasks: Promise<unknown>[] = [];
  const value = await runWithBackgroundTaskHost(
    { waitUntil: (task) => tasks.push(task) },
    () => runWithOutboxKickCollector(fn),
  );
  return { tasks, value };
};

describe("outbox kick after commit", () => {
  concurrentTest("sends a kicked message without the sweep", async () => {
    const { handler, outbox, enqueue } = setup();
    const { tasks, value: id } = await inRequest(async () => {
      const enqueued = await enqueue("hi");
      outbox.kickAfterCommit();
      return enqueued;
    });
    await Promise.all(tasks);

    expect(tasks).toHaveLength(1);
    expect(handler.sends.map((send) => send.ctx.messageId)).toEqual([id]);
    expect((await rowOf(id)).status).toBe("sent");
  });

  concurrentTest(
    "kicks each enqueued message once and only the request's own",
    async () => {
      const { handler, outbox, enqueue } = setup();
      const other = await enqueue("someone else's");
      const { tasks, value: kicked } = await inRequest(async () => {
        const ids = [await enqueue("one"), await enqueue("two")];
        outbox.kickAfterCommit();
        outbox.kickAfterCommit();
        return ids;
      });
      await Promise.all(tasks);

      expect(tasks).toHaveLength(1);
      expect(handler.sends.map((send) => send.ctx.messageId).sort()).toEqual(
        kicked.sort(),
      );
      expect((await rowOf(other)).status).toBe("pending");
    },
  );

  concurrentTest("does nothing outside a kick collector", async () => {
    const { handler, outbox, enqueue } = setup();
    const tasks: Promise<unknown>[] = [];

    await runWithBackgroundTaskHost(
      { waitUntil: (task) => tasks.push(task) },
      async () => {
        await enqueue("hi");
        outbox.kickAfterCommit();
      },
    );

    expect(tasks).toEqual([]);
    expect(handler.sends).toEqual([]);
  });

  concurrentTest("the sweep sends a message whose kick never ran", async () => {
    const { handler, outbox, enqueue } = setup();
    const { tasks, value: id } = await inRequest(() => enqueue("hi"));

    const drained = await drainOutbox({ outbox });

    expect(tasks).toEqual([]);
    expect(drained).toMatchObject({ claimed: 1, sent: 1 });
    expect(handler.sends.map((send) => send.ctx.messageId)).toEqual([id]);
    expect((await rowOf(id)).status).toBe("sent");
  });
});
