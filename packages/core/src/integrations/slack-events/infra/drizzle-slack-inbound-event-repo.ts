import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { slackInboundEvents } from "@scarn/core/lib/db/schema";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  readStoredSlackEventPayload,
} from "../contracts/slack-event-payload-stored";
import type {
  ClaimedSlackInboundEvent,
  SlackInboundEventRepo,
} from "../application/slack-inbound-event-repo";
import type {
  SlackEventOutcome,
  SlackInboundEvent,
} from "../domain/slack-inbound-event";

export type SlackInboundEventRow = typeof slackInboundEvents.$inferSelect;

/** The only code that turns a `slack_inbound_events` row into an event. */
export const slackInboundEventFromRow = (
  row: SlackInboundEventRow,
): StoredReadResult<SlackInboundEvent> => {
  const payload = readStoredSlackEventPayload(row.schemaVersion, row);
  if (!payload.success) {
    return { success: false, reason: `payload_json: ${payload.reason}` };
  }
  return {
    success: true,
    value: {
      id: parseUuidV7(row.id),
      eventId: row.eventId,
      teamId: row.teamId,
      slackUserId: row.slackUserId,
      type: row.type,
      payload: payload.value,
      status: row.status,
      reason: row.reason,
      taskId: row.taskId === null ? null : parseUuidV7(row.taskId),
      pipelineRunId:
        row.pipelineRunId === null ? null : parseUuidV7(row.pipelineRunId),
      receivedAt: row.receivedAt,
      processedAt: row.processedAt,
    },
  };
};

export class DrizzleSlackInboundEventRepo implements SlackInboundEventRepo {
  async insertIfNew(
    event: SlackInboundEvent,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const inserted = await db
      .insert(slackInboundEvents)
      .values({
        id: event.id,
        eventId: event.eventId,
        teamId: event.teamId,
        slackUserId: event.slackUserId,
        type: event.type,
        schemaVersion: CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
        payloadJson: event.payload,
        status: event.status,
        reason: event.reason,
        taskId: event.taskId,
        pipelineRunId: event.pipelineRunId,
        receivedAt: event.receivedAt,
        processedAt: event.processedAt,
      })
      .onConflictDoNothing({ target: slackInboundEvents.eventId })
      .returning({ id: slackInboundEvents.id });
    return inserted.length > 0;
  }

  async claimReceived(
    id: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ClaimedSlackInboundEvent | null> {
    const [row] = await dbExecutor
      .select()
      .from(slackInboundEvents)
      .where(
        and(
          eq(slackInboundEvents.id, id),
          eq(slackInboundEvents.status, "received"),
        ),
      )
      .limit(1)
      .for("update", { skipLocked: true });
    return row ? { id, read: slackInboundEventFromRow(row) } : null;
  }

  async finish(
    id: UuidV7,
    outcome: SlackEventOutcome,
    processedAt: Date,
    dbExecutor: DbExecutor,
  ): Promise<void> {
    await dbExecutor
      .update(slackInboundEvents)
      .set({
        status: outcome.status,
        reason: outcome.reason,
        taskId: outcome.taskId,
        pipelineRunId: outcome.pipelineRunId,
        alsoMatched:
          outcome.alsoMatched && outcome.alsoMatched.length > 0
            ? [...outcome.alsoMatched]
            : null,
        senderName: outcome.senderName ?? null,
        processedAt,
      })
      .where(eq(slackInboundEvents.id, id));
  }

  async listStaleReceivedIds(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({ id: slackInboundEvents.id })
      .from(slackInboundEvents)
      .where(
        and(
          eq(slackInboundEvents.status, "received"),
          lt(slackInboundEvents.receivedAt, before),
        ),
      )
      .orderBy(asc(slackInboundEvents.receivedAt))
      .limit(limit);
    return rows.map((row) => parseUuidV7(row.id));
  }

  async deleteReceivedBefore(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    if (limit <= 0) return 0;
    const db = dbExecutor ?? getDb();
    const batch = db
      .select({ id: slackInboundEvents.id })
      .from(slackInboundEvents)
      .where(lt(slackInboundEvents.receivedAt, before))
      .limit(limit)
      .for("update", { skipLocked: true });
    const deleted = await db
      .delete(slackInboundEvents)
      .where(inArray(slackInboundEvents.id, batch))
      .returning({ id: slackInboundEvents.id });
    return deleted.length;
  }

  async findByEventId(
    eventId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInboundEvent | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackInboundEvents)
      .where(eq(slackInboundEvents.eventId, eventId))
      .limit(1);
    if (!row) return null;
    const read = slackInboundEventFromRow(row);
    if (!read.success) {
      throw new PersistenceError(
        `slack_inbound_events row ${row.id} is unreadable: ${read.reason}`,
        "SLACK_INBOUND_EVENT_ROW_UNREADABLE",
      );
    }
    return read.value;
  }
}
