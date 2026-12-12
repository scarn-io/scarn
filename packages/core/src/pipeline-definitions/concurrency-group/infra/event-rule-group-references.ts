import { and, arrayContains, asc, eq, isNull, sql } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { automationEventRules, automations } from "@scarn/core/lib/db/schema";

export const eventRulesJoiningGroup = async (
  db: DbExecutor,
  projectId: UuidV7,
  name: string,
) =>
  await db
    .select({ id: automationEventRules.id })
    .from(automationEventRules)
    .innerJoin(automations, eq(automations.id, automationEventRules.automationId))
    .where(
      and(
        eq(automations.projectId, projectId),
        isNull(automationEventRules.removedAt),
        arrayContains(automationEventRules.concurrencyGroupKeys, [name]),
      ),
    )
    .orderBy(asc(automationEventRules.id));

export const eventRuleGroupNames = async (
  db: DbExecutor,
  projectId: UuidV7,
) =>
  await db
    .select({
      id: automationEventRules.id,
      name: sql<string>`unnest(${automationEventRules.concurrencyGroupKeys})`,
    })
    .from(automationEventRules)
    .innerJoin(automations, eq(automations.id, automationEventRules.automationId))
    .where(
      and(
        eq(automations.projectId, projectId),
        isNull(automationEventRules.removedAt),
      ),
    )
    .orderBy(asc(automationEventRules.id));
