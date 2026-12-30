import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  inboundEvents,
  inboundEventDispatches,
} from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import { type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { slackEventToStored } from "@/integrations/slack-events/application/slack-event-receive-adapter";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import type { SlackInboundEvent } from "@/integrations/slack-events/domain/slack-inbound-event";

import { slackInboundEventFromRow } from "@/integrations/slack-events/application/slack-inbound-event-projection";

const slackSource = eq(inboundEvents.source, "slack");
/** Compatibility fixture insertion and legacy reads; production uses InboundEventRepo. */
export class SlackInboundEventTestRepo {
  private readonly inboundEventRepo = new DrizzleInboundEventRepo();

  async insertIfNew(
    event: SlackInboundEvent,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    return this.inboundEventRepo.insertIfNew(
      slackEventToStored(event),
      dbExecutor,
    );
  }

  async listStaleReceivedIds(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]> {
    return this.inboundEventRepo.listStaleReceivedIds(
      before,
      limit,
      dbExecutor,
      "slack",
    );
  }

  async deleteReceivedBefore(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    return this.inboundEventRepo.deleteReceivedBefore(
      before,
      limit,
      dbExecutor,
      "slack",
    );
  }

  async findByEventId(
    eventId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInboundEvent | null> {
    const db = dbExecutor ?? getDb();
    const [result] = await db
      .select({ event: inboundEvents, dispatch: inboundEventDispatches })
      .from(inboundEvents)
      .leftJoin(
        inboundEventDispatches,
        and(
          eq(inboundEventDispatches.inboundEventId, inboundEvents.id),
          sql`${inboundEventDispatches.reason} IS DISTINCT FROM 'not_first_match'`,
        ),
      )
      .where(and(slackSource, eq(inboundEvents.externalId, eventId)))
      .limit(1);
    if (!result) return null;
    const read = slackInboundEventFromRow(
      result.event,
      result.dispatch ?? undefined,
    );
    if (!read.success)
      throw new PersistenceError(
        `inbound_events row ${result.event.id} is unreadable: ${read.reason}`,
        "SLACK_INBOUND_EVENT_ROW_UNREADABLE",
      );
    return read.value;
  }
}
