import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { receiveSlackInboundEvent } from "@/integrations/slack-events/domain/slack-inbound-event";
import { SlackInboundEventTestRepo } from "tests/integrations/support/slack-inbound-event-repo";
import { readStoredSlackEventPayload } from "@/integrations/slack-events/contracts/slack-event-payload-stored";
import { getDb } from "@/lib/db";
import { inboundEvents } from "@/lib/db/schema";
import v1AppMention from "../fixtures/v1-app-mention.json";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import { slackEventToStored } from "@/integrations/slack-events/application/slack-event-receive-adapter";

describe("Slack payload storage compatibility", () => {
  test("reads a persisted v2 row with migrated metadata", async () => {
    const id = createUuidV7();
    const eventId = `Ev${id}`;
    const db = getDb();
    try {
      await db.insert(inboundEvents).values({
        id,
        externalId: eventId,
        source: "slack",
        type: "app_mention",
        schemaVersion: 2,
        payloadJson: {
          ...v1AppMention.payloadJson,
          teamId: "T0EXAMPLE",
          slackUserId: "U0EXAMPLE2",
          senderName: "Example Sender",
        },
        receivedAt: new Date(),
      });
      const event = await new SlackInboundEventTestRepo().findByEventId(
        eventId,
      );
      expect(event?.teamId).toBe("T0EXAMPLE");
      expect(event?.payload).toEqual(v1AppMention.payloadJson);
    } finally {
      await db.delete(inboundEvents).where(eq(inboundEvents.id, id));
    }
  });

  test("writes v2 metadata and updates senderName in JSON", async () => {
    const repo = new SlackInboundEventTestRepo();
    const event = receiveSlackInboundEvent({
      eventId: `Ev${createUuidV7()}`,
      teamId: "T0EXAMPLE",
      payload: v1AppMention.payloadJson,
      receivedAt: new Date(),
    });
    const db = getDb();
    try {
      expect(await repo.insertIfNew(event)).toBe(true);
      expect(await repo.insertIfNew(event)).toBe(false);
      await db.transaction(async (tx) => {
        const stored = slackEventToStored(event);
        await new DrizzleInboundEventRepo().finish(
          event.id,
          {
            status: "processed",
            reason: "no_rule",
            payload: {
              schemaVersion: stored.schemaVersion,
              payloadJson: {
                ...(stored.payloadJson as object),
                senderName: "Example Sender",
              },
            },
          },
          new Date(),
          tx,
        );
      });
      const [row] = await db
        .select()
        .from(inboundEvents)
        .where(eq(inboundEvents.id, event.id));
      expect(row?.schemaVersion).toBe(2);
      expect(row?.status).toBe("processed");
      if (!row) throw new Error("Expected the stored Slack event");
      const read = readStoredSlackEventPayload(row.schemaVersion, row);
      expect(read.success && read.value.senderName).toBe("Example Sender");
      expect(read.success && read.value.teamId).toBe(event.teamId);
      expect((await repo.findByEventId(event.eventId))?.payload).toEqual(
        event.payload,
      );
    } finally {
      await db.delete(inboundEvents).where(eq(inboundEvents.id, event.id));
    }
  });
});
