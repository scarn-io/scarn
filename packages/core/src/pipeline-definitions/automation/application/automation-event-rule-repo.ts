import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/** A persisted integration rule, retaining its identity until it is removed. */
export type AutomationEventRuleRecord = {
  id: UuidV7;
  automationId: UuidV7;
  key: string;
  event: string;
  concurrency: { max: number; waiting: number };
  concurrencyGroupKeys: string[];
  removedAt: Date | null;
  createdAt: Date;
};

export type AutomationEventRuleRepo = {
  listLiveByAutomationId(
    automationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord[]>;
  insert(
    rule: AutomationEventRuleRecord,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord>;
  update(
    rule: AutomationEventRuleRecord,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEventRuleRecord>;
};
