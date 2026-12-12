import { and, asc, eq, isNull } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { automationEventRules } from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import { scheduleConcurrencySchema } from "@scarn/sdk/contracts/automation-document";
import type {
  AutomationEventRuleRecord,
  AutomationEventRuleRepo,
} from "../application/automation-event-rule-repo";

const fromRow = (
  row: typeof automationEventRules.$inferSelect,
): AutomationEventRuleRecord => ({
  id: parseUuidV7(row.id),
  automationId: parseUuidV7(row.automationId),
  key: row.key,
  event: row.event,
  concurrency: { max: row.concurrencyMax, waiting: row.concurrencyWaiting },
  concurrencyGroupKeys: row.concurrencyGroupKeys,
  removedAt: row.removedAt,
  createdAt: row.createdAt,
});

const settingsOf = (rule: AutomationEventRuleRecord) => {
  const { max, waiting } = scheduleConcurrencySchema.parse(rule.concurrency);
  return {
    event: rule.event,
    concurrencyMax: max,
    concurrencyWaiting: waiting,
    concurrencyGroupKeys: [...rule.concurrencyGroupKeys],
    removedAt: rule.removedAt,
  };
};

export class DrizzleAutomationEventRuleRepo implements AutomationEventRuleRepo {
  async listLiveByAutomationId(
    automationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord[]> {
    const rows = await (dbExecutor ?? getDb())
      .select()
      .from(automationEventRules)
      .where(
        and(
          eq(automationEventRules.automationId, automationId),
          isNull(automationEventRules.removedAt),
        ),
      )
      .orderBy(asc(automationEventRules.key));
    return rows.map(fromRow);
  }

  async insert(
    rule: AutomationEventRuleRecord,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord> {
    const [row] = await (dbExecutor ?? getDb())
      .insert(automationEventRules)
      .values({
        id: rule.id,
        automationId: rule.automationId,
        key: rule.key,
        createdAt: rule.createdAt,
        ...settingsOf(rule),
      })
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Automation event rule ${rule.id} was not inserted`,
      );
    }
    return fromRow(row);
  }

  async update(
    rule: AutomationEventRuleRecord,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord> {
    const [row] = await (dbExecutor ?? getDb())
      .update(automationEventRules)
      .set(settingsOf(rule))
      .where(eq(automationEventRules.id, rule.id))
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Automation event rule ${rule.id} was not updated`,
      );
    }
    return fromRow(row);
  }
}
