import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { StoredInboundEvent } from "@/integrations/inbound-events/application/inbound-event-repo";
import {
  receiveInboundEvent,
  type InboundEventReceiveAdapter,
} from "@/integrations/inbound-events/application/receive-inbound-event";
import { sweepInboundEvents } from "@/integrations/inbound-events/application/sweep-inbound-events";
import { pruneInboundEvents } from "@/integrations/inbound-events/application/prune-inbound-events";
import { fixedTimeProvider } from "tests/utils";

const now = new Date("2026-12-11T12:00:00Z");
const timeProvider = fixedTimeProvider(now);
const row: StoredInboundEvent = {
  id: createUuidV7(),
  source: "test",
  externalId: "delivery-1",
  type: "test.delivery",
  schemaVersion: 1,
  payloadJson: {},
  status: "received",
  reason: null,
  receivedAt: now,
  processedAt: null,
};

describe("shared inbound ingress", () => {
  const adapter = (
    calls: string[],
  ): InboundEventReceiveAdapter<string, string, string, string> => ({
    verify(value) {
      calls.push("verify");
      return value === "bad-signature"
        ? { kind: "reply", reply: "unauthorized" }
        : { kind: "accepted", value };
    },
    identify(value) {
      calls.push("identify");
      return value === "handshake"
        ? { kind: "reply", reply: "challenge" }
        : { kind: "accepted", value };
    },
    toStored(_event, receivedAt) {
      calls.push("store");
      expect(receivedAt).toEqual(now);
      return row;
    },
  });

  test("verifies and identifies before storage, acknowledging only after insert", async () => {
    const calls: string[] = [];
    const result = await receiveInboundEvent("delivery", {
      adapter: adapter(calls),
      inboundEventRepo: {
        insertIfNew(value) {
          expect(value).toEqual(row);
          calls.push("insert");
          return Promise.resolve(true);
        },
      },
      timeProvider,
    });
    expect(calls).toEqual(["verify", "identify", "store", "insert"]);
    expect(result).toEqual({ outcome: "stored", id: row.id, event: "delivery" });
  });

  test("duplicates still verify but do not return a processable id", async () => {
    const calls: string[] = [];
    const result = await receiveInboundEvent("delivery", {
      adapter: adapter(calls),
      inboundEventRepo: { insertIfNew: () => Promise.resolve(false) },
      timeProvider,
    });
    expect(calls).toEqual(["verify", "identify", "store"]);
    expect(result).toEqual({ outcome: "duplicate", event: "delivery" });
    expect("id" in result).toBe(false);
  });

  test("bad signatures and handshakes bypass serialization and insertion", async () => {
    for (const [input, reply, expectedCalls] of [
      ["bad-signature", "unauthorized", ["verify"]],
      ["handshake", "challenge", ["verify", "identify"]],
    ] as const) {
      const calls: string[] = [];
      expect(await receiveInboundEvent(input, {
        adapter: adapter(calls),
        inboundEventRepo: {
          insertIfNew: () => {
            throw new Error("must not insert");
          },
        },
        timeProvider,
      })).toEqual({ outcome: "reply", reply });
      expect(calls).toEqual([...expectedCalls]);
    }
  });

  test("storage failures cannot produce a success acknowledgement", async () => {
    await expect(receiveInboundEvent("delivery", {
      adapter: adapter([]),
      inboundEventRepo: {
        insertIfNew: () => Promise.reject(new Error("database unavailable")),
      },
      timeProvider,
    })).rejects.toThrow("database unavailable");
  });
});

describe("shared inbound maintenance", () => {
  test("sweeps registered sources with one total bound and counts claim races", async () => {
    const first = createUuidV7();
    const second = createUuidV7();
    const queried: { source: string | undefined; limit: number }[] = [];
    const processed: string[] = [];
    const result = await sweepInboundEvents({ limit: 2 }, {
      inboundEventRepo: {
        listStaleReceivedIds(before, limit, _db, source) {
          expect(before).toEqual(new Date(now.getTime() - 120_000));
          queried.push({ source, limit });
          return Promise.resolve(source === "slack" ? [first] : [second]);
        },
      },
      sources: [
        {
          source: "slack",
          process(id) {
            processed.push(id);
            return Promise.resolve("processed");
          },
        },
        {
          source: "github",
          process(id) {
            processed.push(id);
            return Promise.resolve("skipped");
          },
        },
        {
          source: "unvisited",
          process: () => Promise.reject(new Error("over limit")),
        },
      ],
      timeProvider,
    });
    expect(queried).toEqual([
      { source: "slack", limit: 2 },
      { source: "github", limit: 1 },
    ]);
    expect(processed).toEqual([first, second]);
    expect(result).toEqual({ found: 2, processed: 1, skipped: 1 });
  });

  test("prunes all sources with bounded batches, stopping at a short batch", async () => {
    const deleted = [2, 2, 1];
    let calls = 0;
    const result = await pruneInboundEvents({
      inboundEventRepo: {
        deleteReceivedBefore(before, limit, _db, source) {
          expect(before).toEqual(new Date("2026-11-11T12:00:00Z"));
          expect(limit).toBe(2);
          expect(source).toBeUndefined();
          return Promise.resolve(deleted[calls++] ?? 0);
        },
      },
      timeProvider,
      batchSize: 2,
      maxBatches: 10,
    });
    expect(result).toEqual({ events: 5, batches: 3 });
    expect(calls).toBe(3);
  });

  test("source-specific compatibility pruning obeys its maximum statements", async () => {
    let calls = 0;
    const result = await pruneInboundEvents({
      inboundEventRepo: {
        deleteReceivedBefore(_before, _limit, _db, source) {
          expect(source).toBe("slack");
          calls++;
          return Promise.resolve(2);
        },
      },
      source: "slack",
      timeProvider,
      batchSize: 2,
      maxBatches: 2,
    });
    expect(calls).toBe(2);
    expect(result).toEqual({ events: 4, batches: 2 });
  });
});
