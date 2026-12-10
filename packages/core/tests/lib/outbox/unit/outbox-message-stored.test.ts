import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  readStoredOutboxMessage,
  type OutboxMessageRow,
} from "@/lib/outbox/outbox-message-stored";
import { concurrentTest } from "tests/utils";
import {
  createTestOutboxRegistry,
  readStoredTestEchoPayload,
  readStoredTestEchoResult,
} from "tests/support/outbox-test-echo-topic";
import testEchoV1 from "../fixtures/test-echo-v1.json";

const createdAt = new Date("2026-12-04T12:00:00.000Z");

const rowFrom = (
  overrides: Partial<OutboxMessageRow> = {},
): OutboxMessageRow => ({
  id: createUuidV7(),
  topic: "test.echo",
  projectId: null,
  schemaVersion: testEchoV1.schemaVersion,
  payloadJson: testEchoV1.payloadJson,
  dedupeKey: "k1",
  orderingKey: null,
  status: "sent",
  attempts: 1,
  nextAttemptAt: createdAt,
  claimedUntil: null,
  expiresAt: new Date(createdAt.getTime() + 60_000),
  lastErrorCode: null,
  lastErrorMessage: null,
  resultJson: testEchoV1.resultJson,
  createdAt,
  sentAt: createdAt,
  ...overrides,
});

describe("outbox message stored read", () => {
  concurrentTest(
    "reads the test.echo v1 fixture through the topic's readers",
    () => {
      expect(readStoredTestEchoPayload(1, testEchoV1)).toEqual({
        success: true,
        value: { text: "hello from the outbox" },
      });
      expect(readStoredTestEchoResult(1, testEchoV1)).toEqual({
        success: true,
        value: { echoed: "hello from the outbox" },
      });
    },
  );

  concurrentTest("reads a row through the row mapper", () => {
    const { registry } = createTestOutboxRegistry();
    const read = readStoredOutboxMessage(rowFrom(), registry);
    if (!read.success) throw new Error(read.reason);
    expect(read.value.payload).toEqual({ text: "hello from the outbox" });
    expect(read.value.result).toEqual({ echoed: "hello from the outbox" });
    expect(read.value.status).toBe("sent");
  });

  concurrentTest("reads a row with no result yet", () => {
    const { registry } = createTestOutboxRegistry();
    const read = readStoredOutboxMessage(
      rowFrom({ status: "pending", resultJson: null, sentAt: null }),
      registry,
    );
    if (!read.success) throw new Error(read.reason);
    expect(read.value.result).toBeNull();
  });

  for (const [name, overrides] of [
    ["an unregistered topic", { topic: "gone.topic" }],
    ["an unknown schema version", { schemaVersion: 99 }],
    ["a broken payload", { payloadJson: { text: 42 } }],
    ["a broken result", { resultJson: ["nope"] }],
  ] as const) {
    concurrentTest(`reports ${name} as unreadable`, () => {
      const { registry } = createTestOutboxRegistry();
      const read = readStoredOutboxMessage(rowFrom(overrides), registry);
      expect(read.success).toBe(false);
    });
  }
});
