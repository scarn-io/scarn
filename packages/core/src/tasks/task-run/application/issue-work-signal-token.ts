import { defaultPlanId } from "@scarn/core/billing/plan/application/default-plan-id";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor, DbTransaction } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import { meterBeforeUsage } from "@scarn/core/billing/usage-meter/application/meter-before-usage";
import { currentBillingPeriod } from "@scarn/core/billing/usage-meter/domain/billing-period";
import { UsageLimitReachedDomainEvent } from "@scarn/core/billing/usage-meter/domain/usage-limit-reached.domain-event";
import {
  issueWorkSignalTokenInputSchema,
  type IssueWorkSignalTokenInput,
  type WorkSignalTokenContract,
} from "../contracts/work-signal-token-contracts";
import { signWorkSignalToken } from "../domain/work-signal-token";
import type { WorkSignalConnectionConfig } from "./work-signal";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import { recordMachineReport } from "@scarn/core/machines/machine/application/record-machine-report";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";

const WORK_SIGNAL_TOKEN_TTL_SECONDS = 60 * 60;

export type IssueWorkSignalTokenDeps = {
  userAuthz: UserAuthorizationService;
  usageMeterRepo: Pick<UsageMeterRepo, "addUsage">;
  domainEventDispatcher: Pick<InMemoryDomainEventDispatcher, "publish">;
  workSignalConnection: WorkSignalConnectionConfig | null;
  timeProvider: TimeProvider;
  machineRepo: Pick<MachineRepo, "recordReport">;
  analytics: AnalyticsPort;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * Issues a 60-minute token a worker uses to subscribe to push wake-ups for a
 * project. Requires the same permission as claiming. The token carries the
 * project's org id so the edge Worker can limit and meter per org.
 *
 * When the worker sends a `machineId`, its machine is recorded and linked to
 * the project (ADR 0028), even when push is not configured, and the token
 * carries it as `mid`.
 *
 * Each issued token counts as one push session against the org's monthly
 * meter, added in one statement before the token is signed. At the cap it
 * throws a 402 `USAGE_LIMIT_EXCEEDED_SIGNAL` inside the metering transaction,
 * which rolls the add back, and signs nothing. 404s
 * when push is not configured, which workers read as "keep polling", and
 * records no session.
 */
export const issueWorkSignalToken = async (
  projectId: UuidV7,
  input: IssueWorkSignalTokenInput,
  deps: IssueWorkSignalTokenDeps,
): Promise<WorkSignalTokenContract> => {
  const { userAuthz, workSignalConnection, timeProvider } = deps;
  const parsedInput = issueWorkSignalTokenInputSchema.parse(input);
  const { orgId } = await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:write",
  });
  const machineId = await recordMachineReport(
    userAuthz.actorId,
    projectId,
    parsedInput,
    deps,
    deps.dbExecutor,
  );
  if (!workSignalConnection) {
    throw new CoreError({
      code: "WORK_SIGNAL_NOT_CONFIGURED",
      message: "Push wake-ups are not configured",
      status: 404,
    });
  }

  await (deps.dbExecutor ?? getDb()).transaction(async (tx) => {
    await recordPushSession(orgId, deps, tx);
  });

  const exp =
    Math.floor(timeProvider.now().getTime() / 1000) +
    WORK_SIGNAL_TOKEN_TTL_SECONDS;
  const token = await signWorkSignalToken(
    {
      pid: projectId,
      oid: orgId,
      sub: parsedInput.workerId ?? userAuthz.actorId,
      ...(machineId === null ? {} : { mid: machineId }),
      exp,
    },
    workSignalConnection.tokenSecret,
  );
  return {
    url: workSignalConnection.url,
    token,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
};

const recordPushSession = async (
  orgId: UuidV7,
  {
    usageMeterRepo,
    domainEventDispatcher,
    timeProvider,
  }: IssueWorkSignalTokenDeps,
  tx: DbTransaction,
): Promise<void> => {
  const period = currentBillingPeriod(timeProvider.now());
  const usage = { signalTokens: 1 };
  const added = await usageMeterRepo.addUsage(
    orgId,
    period,
    defaultPlanId(),
    usage,
    tx,
  );
  const nextMeter = meterBeforeUsage(added, usage).recordSignalToken();

  if (nextMeter.limitReached) {
    await domainEventDispatcher.publish(
      [
        new UsageLimitReachedDomainEvent({
          orgId: nextMeter.orgId,
          period: nextMeter.period,
          kind: nextMeter.limitReached,
        }),
      ],
      tx,
    );
  }
};
