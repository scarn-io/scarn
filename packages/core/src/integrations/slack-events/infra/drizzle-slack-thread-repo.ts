import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { pipelineRuns, slackThreads } from "@scarn/core/lib/db/schema";
import type { SlackThreadRepo } from "../application/slack-thread-repo";
import {
  startSlackThread,
  type SlackThread,
  type SlackThreadKey,
} from "../domain/slack-thread";

type SlackThreadRow = typeof slackThreads.$inferSelect;

const slackThreadFromRow = (row: SlackThreadRow): SlackThread => ({
  id: parseUuidV7(row.id),
  teamId: row.teamId,
  channelId: row.channelId,
  threadTs: row.threadTs,
  slackIntegrationId: parseUuidV7(row.slackIntegrationId),
  ackTs: row.ackTs,
});

export class DrizzleSlackThreadRepo implements SlackThreadRepo {
  async findByKey(
    key: SlackThreadKey,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackThreads)
      .where(
        and(
          eq(slackThreads.teamId, key.teamId),
          eq(slackThreads.channelId, key.channelId),
          eq(slackThreads.threadTs, key.threadTs),
        ),
      )
      .limit(1);
    return row ? slackThreadFromRow(row) : null;
  }

  async findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackThreads)
      .where(eq(slackThreads.id, id))
      .limit(1);
    return row ? slackThreadFromRow(row) : null;
  }

  async findOrCreate(
    create: SlackThreadKey & { slackIntegrationId: UuidV7 },
    dbExecutor: DbExecutor,
  ): Promise<SlackThread> {
    await this.insert(
      startSlackThread(create),
      dbExecutor,
    );
    const [row] = await dbExecutor
      .select()
      .from(slackThreads)
      .where(
        and(
          eq(slackThreads.teamId, create.teamId),
          eq(slackThreads.channelId, create.channelId),
          eq(slackThreads.threadTs, create.threadTs),
        ),
      )
      .limit(1)
      .for("update");
    if (!row) {
      throw new PersistenceError(
        `slack thread ${create.channelId}/${create.threadTs} vanished after insert`,
        "SLACK_THREAD_NOT_FOUND",
      );
    }
    return slackThreadFromRow(row);
  }

  async deleteWithoutRuns(
    ids: readonly UuidV7[],
    createdBefore: Date,
    dbExecutor: DbExecutor,
  ): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const locked = await dbExecutor
      .select({ id: slackThreads.id })
      .from(slackThreads)
      .where(
        and(
          inArray(slackThreads.id, [...ids]),
          lt(slackThreads.createdAt, createdBefore),
        ),
      )
      .for("update", { skipLocked: true });
    if (locked.length === 0) {
      return 0;
    }
    const deleted = await dbExecutor
      .delete(slackThreads)
      .where(
        and(
          inArray(
            slackThreads.id,
            locked.map((row) => row.id),
          ),
          sql`not exists (
            select 1 from ${pipelineRuns}
            where ${pipelineRuns.startedBySlackThreadId} = ${slackThreads.id}
          )`,
        ),
      )
      .returning({ id: slackThreads.id });
    return deleted.length;
  }

  async insert(thread: SlackThread, dbExecutor?: DbExecutor): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const inserted = await db
      .insert(slackThreads)
      .values({
        id: thread.id,
        teamId: thread.teamId,
        channelId: thread.channelId,
        threadTs: thread.threadTs,
        slackIntegrationId: thread.slackIntegrationId,
        ackTs: thread.ackTs,
      })
      .onConflictDoNothing({
        target: [
          slackThreads.teamId,
          slackThreads.channelId,
          slackThreads.threadTs,
        ],
      })
      .returning({ id: slackThreads.id });
    return inserted.length > 0;
  }

  async setAckTs(
    key: SlackThreadKey,
    ackTs: string,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .update(slackThreads)
      .set({ ackTs })
      .where(
        and(
          eq(slackThreads.teamId, key.teamId),
          eq(slackThreads.channelId, key.channelId),
          eq(slackThreads.threadTs, key.threadTs),
        ),
      );
  }

  async listIntegrationIdsWithThreads(
    integrationIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Set<UuidV7>> {
    if (integrationIds.length === 0) {
      return new Set();
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .selectDistinct({ slackIntegrationId: slackThreads.slackIntegrationId })
      .from(slackThreads)
      .where(inArray(slackThreads.slackIntegrationId, [...integrationIds]));
    return new Set(rows.map((row) => parseUuidV7(row.slackIntegrationId)));
  }
}
