import { and, eq, inArray } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { slackThreads } from "@scarn/core/lib/db/schema";
import type { SlackThreadRepo } from "../application/slack-thread-repo";
import type { SlackThread, SlackThreadKey } from "../domain/slack-thread";

type SlackThreadRow = typeof slackThreads.$inferSelect;

const slackThreadFromRow = (row: SlackThreadRow): SlackThread => ({
  id: parseUuidV7(row.id),
  teamId: row.teamId,
  channelId: row.channelId,
  threadTs: row.threadTs,
  conversationId: parseUuidV7(row.conversationId),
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

  async findByConversationId(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackThread | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackThreads)
      .where(eq(slackThreads.conversationId, conversationId))
      .limit(1);
    return row ? slackThreadFromRow(row) : null;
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
        conversationId: thread.conversationId,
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
