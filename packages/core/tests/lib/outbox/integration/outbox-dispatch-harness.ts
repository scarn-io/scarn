import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import { createLogger } from "@scarn/observability/logging";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import type { OutboxPolicy } from "@/lib/outbox/outbox-handler";
import type { TimeProvider } from "@/lib/time-provider";
import { createTestOutboxRegistry } from "tests/support/outbox-test-echo-topic";

/**
 * Setup for the outbox dispatch tests: each test gets its own echo topic
 * (tests run at once against one database), a clock it moves by hand, and
 * a logger whose lines it can read.
 */
export type Clock = TimeProvider & { advance(ms: number): void };

const createClock = (): Clock => {
  let now = new Date("2026-12-04T12:00:00.000Z");
  return {
    now: () => now,
    nowIso: () => now.toISOString(),
    advance: (ms) => {
      now = new Date(now.getTime() + ms);
    },
  };
};

export type LogLine = Record<string, unknown> & { msg: string };

const captureLogger = () => {
  const lines: LogLine[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(JSON.parse(chunk.toString("utf8")) as LogLine);
      callback();
    },
  });
  return { lines, logger: createLogger({ name: "test" }, destination) };
};

export const setupOutboxDispatch = (policy: Partial<OutboxPolicy> = {}) => {
  const topic = `test.echo.${createUuidV7()}`;
  const { registry, handler } = createTestOutboxRegistry(policy, { topic });
  const clock = createClock();
  const { lines, logger } = captureLogger();
  const createOutbox = () =>
    createAppContext({
      outboxHandlerRegistry: registry,
      timeProvider: clock,
      logger,
    }).outbox;
  const outbox = createOutbox();
  const enqueue = (text: string, orderingKey: string | null = null) =>
    getDb().transaction((tx) =>
      outbox.enqueue(tx, {
        topic,
        dedupeKey: createUuidV7(),
        orderingKey,
        payload: { text },
      }),
    );
  const dispatch = () => outbox.dispatch({ limit: 50, budgetMs: 30_000 });
  return {
    topic,
    handler,
    clock,
    lines,
    outbox,
    createOutbox,
    enqueue,
    dispatch,
  };
};

export const rowOf = async (id: UuidV7) => {
  const [row] = await getDb()
    .select()
    .from(outboxMessages)
    .where(eq(outboxMessages.id, id));
  if (!row) throw new Error(`No outbox row ${id}`);
  return row;
};

export const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
