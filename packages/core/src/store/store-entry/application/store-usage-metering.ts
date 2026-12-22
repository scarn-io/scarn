import { defaultPlanId } from "@scarn/core/billing/plan/application/default-plan-id";
import { PlanLimits } from "@scarn/core/billing/plan/domain/plan-limits";
import { ensureUsageAllowed } from "@scarn/core/billing/usage-meter/application/ensure-usage-allowed";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import { currentBillingPeriod } from "@scarn/core/billing/usage-meter/domain/billing-period";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";

export type StoreUsageMeteringDeps = {
  projectRepo: Pick<ProjectRepo, "load">;
  usageMeterRepo: UsageMeterRepo;
};

/** The org a project's store bills to, and that org's plan limits. */
export type StorePlan = {
  orgId: UuidV7;
  period: string;
  limits: PlanLimits;
};

/**
 * Resolves the project's org and the plan of its current meter (the
 * deployment's default plan when the org has no meter yet). The meter row
 * isn't locked here: {@link meterStoreBytes} locks it after the batch's
 * entry rows, the same order the expiry sweep takes them in.
 */
export const loadStorePlan = async (
  projectId: UuidV7,
  now: Date,
  deps: StoreUsageMeteringDeps,
  dbExecutor?: DbExecutor,
): Promise<StorePlan> => {
  const project = await deps.projectRepo.load(projectId, dbExecutor);
  if (!project) {
    throw new ResourceNotFoundError("Project", projectId);
  }
  const period = currentBillingPeriod(now);
  const planId =
    (await deps.usageMeterRepo.loadPlanId(project.orgId, period, dbExecutor)) ??
    defaultPlanId();
  return {
    orgId: project.orgId,
    period,
    limits: PlanLimits.for(planId),
  };
};

/**
 * Adds a batch's net stored-byte change to the org's `storageBytes`. Growth
 * must fit the org's storage cap, or this throws `UsageLimitExceededError`
 * (kind `storage`) so the caller's transaction rolls back. Store writes never
 * count as metered writes or reads.
 */
export const meterStoreBytes = async (
  plan: StorePlan,
  bytes: number,
  deps: StoreUsageMeteringDeps & { timeProvider: TimeProvider },
  tx: DbExecutor,
): Promise<void> => {
  if (bytes === 0) {
    return;
  }
  if (bytes > 0) {
    const allowed = await ensureUsageAllowed(
      plan.orgId,
      "storage",
      { addBytes: bytes },
      {
        usageMeterRepo: deps.usageMeterRepo,
        timeProvider: deps.timeProvider,
        dbExecutor: tx,
      },
    );
    if (!allowed.ok) {
      throw allowed.error;
    }
  }
  await deps.usageMeterRepo.addUsage(
    plan.orgId,
    plan.period,
    defaultPlanId(),
    { storageBytes: bytes },
    tx,
  );
};
