import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { InvariantViolationError } from "@/lib/errors";
import {
  OUTBOX_ERROR_MESSAGE_MAX_LENGTH,
  OUTBOX_RETRY_DELAYS_MS,
  OUTBOX_RETRY_JITTER,
  OutboxMessage,
  outboxRetryDelayMs,
} from "@/lib/outbox/outbox-message";
import { concurrentTest } from "tests/utils";

const now = new Date("2026-12-04T12:00:00.000Z");
const at = (ms: number) => new Date(now.getTime() + ms);
const hour = 60 * 60_000;
const lease = 60_000;
const midpoint = () => 0.5;

const createMessage = (maxAgeMs = 24 * hour) =>
  OutboxMessage.create({
    topic: "test.echo",
    projectId: null,
    schemaVersion: 1,
    payload: { text: "hi" },
    dedupeKey: "k1",
    orderingKey: null,
    now,
    maxAgeMs,
  });

describe("OutboxMessage", () => {
  concurrentTest("is created pending, due now, expiring after maxAge", () => {
    const message = createMessage(2 * hour);
    expect(message.status).toBe("pending");
    expect(message.attempts).toBe(0);
    expect(message.nextAttemptAt).toEqual(now);
    expect(message.expiresAt).toEqual(at(2 * hour));
    expect(message.sentAt).toBeNull();
  });

  concurrentTest("refuses an empty topic or dedupe key", () => {
    expect(() =>
      OutboxMessage.create({
        topic: " ",
        projectId: null,
        schemaVersion: 1,
        payload: {},
        dedupeKey: "k",
        orderingKey: null,
        now,
        maxAgeMs: hour,
      }),
    ).toThrow(InvariantViolationError);
    expect(() =>
      OutboxMessage.create({
        topic: "t",
        projectId: null,
        schemaVersion: 1,
        payload: {},
        dedupeKey: "",
        orderingKey: null,
        now,
        maxAgeMs: hour,
      }),
    ).toThrow(InvariantViolationError);
  });

  concurrentTest("claim leases the message and counts the attempt", () => {
    const claimed = createMessage().claim(now, lease);
    expect(claimed.status).toBe("sending");
    expect(claimed.attempts).toBe(1);
    expect(claimed.claimedUntil).toEqual(at(lease));
  });

  concurrentTest(
    "claim refuses a message that isn't due or isn't pending",
    () => {
      const claimed = createMessage().claim(now, lease);
      expect(() => claimed.claim(now, lease)).toThrow(InvariantViolationError);
      const retrying = claimed.scheduleRetry({
        now,
        code: "busy",
        policy: { maxAttempts: 5 },
        random: midpoint,
      });
      expect(() => retrying.claim(now, lease)).toThrow(InvariantViolationError);
      expect(retrying.claim(retrying.nextAttemptAt, lease).attempts).toBe(2);
    },
  );

  concurrentTest("markSent records the result and send time", () => {
    const sent = createMessage()
      .claim(now, lease)
      .markSent(at(1000), { echoed: "hi" });
    expect(sent.status).toBe("sent");
    expect(sent.result).toEqual({ echoed: "hi" });
    expect(sent.sentAt).toEqual(at(1000));
    expect(sent.claimedUntil).toBeNull();
    expect(sent.isFinished).toBe(true);
  });

  concurrentTest("markSent refuses a message that isn't sending", () => {
    expect(() => createMessage().markSent(now, null)).toThrow(
      InvariantViolationError,
    );
  });

  concurrentTest("scheduleRetry backs off and keeps the error", () => {
    const retrying = createMessage()
      .claim(now, lease)
      .scheduleRetry({
        now,
        code: "rate_limited",
        message: "slow down",
        policy: { maxAttempts: 5 },
        random: midpoint,
      });
    expect(retrying.status).toBe("pending");
    expect(retrying.nextAttemptAt).toEqual(at(10_000));
    expect(retrying.claimedUntil).toBeNull();
    expect(retrying.lastErrorCode).toBe("rate_limited");
    expect(retrying.lastErrorMessage).toBe("slow down");
  });

  concurrentTest("scheduleRetry uses a later retryAfter", () => {
    const retrying = createMessage()
      .claim(now, lease)
      .scheduleRetry({
        now,
        code: "rate_limited",
        retryAfterMs: 45_000,
        policy: { maxAttempts: 5 },
        random: midpoint,
      });
    expect(retrying.nextAttemptAt).toEqual(at(45_000));
  });

  concurrentTest("scheduleRetry gives up at maxAttempts", () => {
    const failed = createMessage()
      .claim(now, lease)
      .scheduleRetry({
        now,
        code: "busy",
        policy: { maxAttempts: 1 },
        random: midpoint,
      });
    expect(failed.status).toBe("failed");
    expect(failed.lastErrorCode).toBe("busy");
  });

  concurrentTest(
    "scheduleRetry gives up when the retry would be past expiresAt",
    () => {
      const failed = createMessage(5_000)
        .claim(now, lease)
        .scheduleRetry({
          now,
          code: "busy",
          policy: { maxAttempts: 10 },
          random: midpoint,
        });
      expect(failed.status).toBe("failed");
    },
  );

  concurrentTest("markFailed truncates the error message", () => {
    const failed = createMessage()
      .claim(now, lease)
      .markFailed("bad_request", "x".repeat(5000));
    expect(failed.status).toBe("failed");
    expect(failed.lastErrorMessage?.length).toBe(
      OUTBOX_ERROR_MESSAGE_MAX_LENGTH,
    );
  });

  concurrentTest("markCancelled records the reason", () => {
    const cancelled = createMessage().markCancelled("thread deleted");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.lastErrorCode).toBe("cancelled");
    expect(cancelled.lastErrorMessage).toBe("thread deleted");
  });

  concurrentTest("finished messages can't move again", () => {
    const sent = createMessage().claim(now, lease).markSent(now, null);
    expect(() => sent.markFailed("x")).toThrow(InvariantViolationError);
    expect(() => sent.markCancelled("x")).toThrow(InvariantViolationError);
    expect(() =>
      sent.scheduleRetry({ now, code: "x", policy: { maxAttempts: 5 } }),
    ).toThrow(InvariantViolationError);
  });

  concurrentTest("rehydrate keeps every field", () => {
    const props = {
      ...createMessage().claim(now, lease).toProps(),
      id: createUuidV7(),
    };
    expect(OutboxMessage.rehydrate(props).toProps()).toEqual(props);
  });
});

describe("outboxRetryDelayMs", () => {
  concurrentTest("follows 10s, 30s, 2min, 10min, then every 30min", () => {
    const delays = [1, 2, 3, 4, 5, 6, 9].map((attempts) =>
      outboxRetryDelayMs(attempts, { random: midpoint }),
    );
    expect(delays).toEqual([
      10_000, 30_000, 120_000, 600_000, 1_800_000, 1_800_000, 1_800_000,
    ]);
  });

  concurrentTest("stays within the jitter bounds", () => {
    OUTBOX_RETRY_DELAYS_MS.forEach((base, index) => {
      const low = outboxRetryDelayMs(index + 1, { random: () => 0 });
      const high = outboxRetryDelayMs(index + 1, { random: () => 0.999999 });
      expect(low).toBe(Math.round(base * (1 - OUTBOX_RETRY_JITTER)));
      expect(high).toBeLessThanOrEqual(base * (1 + OUTBOX_RETRY_JITTER));
      expect(high).toBeGreaterThan(base);
    });
    for (let sample = 0; sample < 200; sample += 1) {
      const delay = outboxRetryDelayMs(2);
      expect(delay).toBeGreaterThanOrEqual(30_000 * (1 - OUTBOX_RETRY_JITTER));
      expect(delay).toBeLessThanOrEqual(30_000 * (1 + OUTBOX_RETRY_JITTER));
    }
  });

  concurrentTest("uses retryAfter only when it is later", () => {
    expect(
      outboxRetryDelayMs(1, { retryAfterMs: 1000, random: midpoint }),
    ).toBe(10_000);
    expect(
      outboxRetryDelayMs(1, { retryAfterMs: 90_000, random: midpoint }),
    ).toBe(90_000);
  });
});
