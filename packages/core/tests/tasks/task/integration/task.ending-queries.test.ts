/**
 * What Finish reads of the conversation: its last agent message for the
 * Task's summary, and the messages not yet delivered (a waiting turn refuses
 * it). No summary comment is posted, so nothing else is read. Only the
 * response lists every message.
 */
import { afterAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import pg from "pg";
import { getDb, runWithSqlClient } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

const MESSAGE_READ = /^select [\s\S]* from "app"\."conversation_messages"/i;
const UNDELIVERED = /"delivered_to_task_run_id" is null/i;
const BY_AUTHOR_KIND = /"app"\."conversation_messages"\."author_kind" = \$2/i;

/** A pool that records the text of every statement its clients run. */
const countingPool = () => {
  const statements: string[] = [];
  const pool = new pg.Pool({
    connectionString: process.env["DATABASE_URL"] ?? "",
    max: 2,
  });
  pool.on("connect", (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as { query: unknown }).query = (...args: unknown[]) => {
      const [first] = args;
      const text =
        typeof first === "string"
          ? first
          : ((first as { text?: string } | undefined)?.text ?? "");
      statements.push(text);
      return query(...args);
    };
  });
  return { pool, statements };
};

describe("ending a Task: conversation queries", () => {
  const { requireSetup, conversationRoutes, taskRoutes, handedOver, yieldRun } =
    createHandOverHarness();
  const { pool, statements } = countingPool();

  afterAll(async () => {
    await pool.end();
  });

  concurrentTest(
    "Finish lists the messages only for its response",
    async () => {
      const { workItemId, taskId, conversationId } =
        await handedOver("conversation");
      await unwrapAsync(
        conversationRoutes(conversationId).messages.post(
          { body: "v2, please." },
          { headers: requireSetup().headers },
        ),
      );
      const continuation = (
        await getDb()
          .select({
            id: taskRuns.id,
            turn: taskRuns.turn,
            attempt: taskRuns.attempt,
          })
          .from(taskRuns)
          .where(eq(taskRuns.taskId, taskId))
      )
        .sort(
          (left, right) =>
            left.turn - right.turn || left.attempt - right.attempt,
        )
        .at(-1);
      if (!continuation) {
        throw new Error("Expected a continuation");
      }
      await yieldRun(workItemId, continuation.id, {
        message: "Decided on v2 with you.",
        workBranch: "scarn/summary-1",
      });

      statements.length = 0;
      await runWithSqlClient(pool, () =>
        unwrapAsync(
          taskRoutes(taskId).finish.post(undefined, {
            headers: requireSetup().headers,
          }),
        ),
      );

      const messageReads = statements.filter((text) => MESSAGE_READ.test(text));
      expect(messageReads).toHaveLength(3);
      expect(
        messageReads.filter((text) => UNDELIVERED.test(text)),
      ).toHaveLength(1);
      expect(
        messageReads.filter(
          (text) => !BY_AUTHOR_KIND.test(text) && !UNDELIVERED.test(text),
        ),
      ).toHaveLength(1);
    },
  );
});
