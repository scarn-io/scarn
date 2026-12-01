/**
 * What Done reads of the conversation: its last agent message for the
 * Task's summary, then whether a person wrote in it and that message again
 * for the summary comment. Only the response lists every message.
 */
import { afterAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import pg from "pg";
import { getDb, runWithSqlClient } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

const MESSAGE_READ = /^select [\s\S]* from "app"\."conversation_messages"/i;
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
  const { requireSetup, conversationRoutes, handedOver, yieldRun } =
    createHandOverHarness();
  const { pool, statements } = countingPool();

  afterAll(async () => {
    await pool.end();
  });

  concurrentTest("Done lists the messages only for its response", async () => {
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
        .select({ id: taskRuns.id, number: taskRuns.number })
        .from(taskRuns)
        .where(eq(taskRuns.taskId, taskId))
    )
      .sort((left, right) => left.number - right.number)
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
        conversationRoutes(conversationId).done.post(undefined, {
          headers: requireSetup().headers,
        }),
      ),
    );

    const messageReads = statements.filter((text) => MESSAGE_READ.test(text));
    expect(messageReads).toHaveLength(4);
    expect(
      messageReads.filter((text) => !BY_AUTHOR_KIND.test(text)),
    ).toHaveLength(1);
  });
});
