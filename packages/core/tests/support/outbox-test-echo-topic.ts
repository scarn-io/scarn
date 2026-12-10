import { z } from "zod";
import { createStoredReader } from "@/lib/db/stored-json";
import type {
  OutboxGaveUpError,
  OutboxHandler,
  OutboxPolicy,
  OutboxSendContext,
  OutboxSendOutcome,
  StoredOutboxPayloadColumns,
  StoredOutboxResultColumns,
} from "@/lib/outbox/outbox-handler";
import { OutboxHandlerRegistry } from "@/lib/outbox/outbox-handler-registry";

/**
 * `test.echo`: a topic registered only by tests. Its payload is a message
 * to echo back; the fake handler returns the outcomes queued with
 * `respondWith` (then `sent` with the echoed text; a queued `Error` is
 * thrown), and records every send, `onSent` and `onGaveUp`. `duringSend`
 * runs inside each send, before it answers, so a test can block a send or
 * look at the database mid-send. Tests that dispatch run at once against
 * one database, so each passes its own `topic`.
 * Fixtures for its stored readers are in `tests/lib/outbox/fixtures`.
 */

export const TEST_ECHO_TOPIC = "test.echo";

export type TestEchoPayload = { text: string };
export type TestEchoResult = { echoed: string };

const storedTestEchoPayloadV1Schema = z.object({ text: z.string() });
const storedTestEchoResultV1Schema = z.object({ echoed: z.string() });

export const readStoredTestEchoPayload = createStoredReader<
  StoredOutboxPayloadColumns,
  TestEchoPayload,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) =>
      storedTestEchoPayloadV1Schema.safeParse(columns.payloadJson),
  },
});

export const readStoredTestEchoResult = createStoredReader<
  StoredOutboxResultColumns,
  TestEchoResult,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => storedTestEchoResultV1Schema.safeParse(columns.resultJson),
  },
});

export const testEchoPolicy: OutboxPolicy = {
  maxAttempts: 5,
  maxAgeMs: 24 * 60 * 60_000,
  leaseForMs: 60_000,
  concurrency: 4,
  retryOnUnknownOutcome: "once",
};

export type FakeEchoResponse = OutboxSendOutcome<TestEchoResult> | Error;

export type FakeEchoHandler = OutboxHandler<TestEchoPayload, TestEchoResult> & {
  sends: Array<{ payload: TestEchoPayload; ctx: OutboxSendContext }>;
  sentCalls: Array<{ id: string; result: TestEchoResult }>;
  gaveUpCalls: Array<{ id: string; error: OutboxGaveUpError }>;
  duringSend:
    | ((payload: TestEchoPayload, ctx: OutboxSendContext) => Promise<void>)
    | null;
  respondWith(...outcomes: FakeEchoResponse[]): void;
};

export const createFakeEchoHandler = (
  policy: Partial<OutboxPolicy> = {},
  options: { topic?: string } = {},
): FakeEchoHandler => {
  const queued: FakeEchoResponse[] = [];
  const handler: FakeEchoHandler = {
    topic: options.topic ?? TEST_ECHO_TOPIC,
    schemaVersion: 1,
    payload: readStoredTestEchoPayload,
    result: readStoredTestEchoResult,
    policy: { ...testEchoPolicy, ...policy },
    sends: [],
    sentCalls: [],
    gaveUpCalls: [],
    duringSend: null,
    respondWith: (...outcomes) => {
      queued.push(...outcomes);
    },
    send: async (payload, ctx) => {
      handler.sends.push({ payload, ctx });
      const response = queued.shift() ?? {
        kind: "sent",
        result: { echoed: payload.text },
      };
      await handler.duringSend?.(payload, ctx);
      if (response instanceof Error) {
        throw response;
      }
      return response;
    },
    onSent: (message, result) => {
      handler.sentCalls.push({ id: message.id, result });
      return Promise.resolve();
    },
    onGaveUp: (message, error) => {
      handler.gaveUpCalls.push({ id: message.id, error });
      return Promise.resolve();
    },
  };
  return handler;
};

/** A registry with only the echo topic registered, and its fake handler. */
export const createTestOutboxRegistry = (
  policy: Partial<OutboxPolicy> = {},
  options: { topic?: string } = {},
): { registry: OutboxHandlerRegistry; handler: FakeEchoHandler } => {
  const registry = new OutboxHandlerRegistry();
  const handler = createFakeEchoHandler(policy, options);
  registry.register(handler);
  return { registry, handler };
};
