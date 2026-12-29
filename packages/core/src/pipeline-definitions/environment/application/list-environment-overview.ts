import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  listEnvironmentOverviewInputSchema,
  type EnvironmentOverviewContract,
  type EnvironmentRunStatsContract,
  type ListEnvironmentOverviewInput,
} from "../contracts/environment-contracts";
import type { EnvironmentRepo, EnvironmentRunStats } from "./environment-repo";
import {
  type EnvironmentContractMapperDeps,
  environmentContentToResponse,
  environmentsToContracts,
} from "./environment-contract-mapper";

const STATS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Fewer start-time samples than this show no median. */
export const MIN_START_SAMPLES = 5;

const statsToContract = (
  stats: EnvironmentRunStats | undefined,
): EnvironmentRunStatsContract => {
  if (!stats) {
    return { runningNow: 0, runs7d: 0, p50StartMs: null, startSamples: 0 };
  }
  return {
    runningNow: stats.runningNow,
    runs7d: stats.runs7d,
    p50StartMs:
      stats.startSamples < MIN_START_SAMPLES ? null : stats.p50StartMs,
    startSamples: stats.startSamples,
  };
};

/**
 * The Environments page: every live named environment with its latest
 * content, the active steps and chat defaults that name it, and its runs
 * (running now, the last 7 days, p50 start time). Requires `executions:read`.
 */
export const listEnvironmentOverview = async (
  input: ListEnvironmentOverviewInput,
  {
    userAuthz,
    environmentRepo,
    timeProvider,
    dbExecutor,
    ...deps
  }: EnvironmentContractMapperDeps & {
    userAuthz: UserAuthorizationService;
    environmentRepo: EnvironmentRepo;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<EnvironmentOverviewContract[]> => {
  const { projectId } = listEnvironmentOverviewInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
  });
  const now = timeProvider.now();
  const since = new Date(now.getTime() - STATS_WINDOW_MS);
  const [rows, assignments, chatDefaultsName, runStats] = await Promise.all([
    environmentRepo.listLiveWithLatestVersion(projectId, dbExecutor),
    environmentRepo.listStepAssignments(projectId, dbExecutor),
    environmentRepo.findChatDefaultsEnvironmentName(projectId, dbExecutor),
    environmentRepo.listRunStats(projectId, { now, since }, dbExecutor),
  ]);
  const contracts = await environmentsToContracts(rows, deps, dbExecutor);
  const statsById = new Map(
    runStats.map((stats) => [stats.environmentId, stats]),
  );
  const contentById = new Map(
    rows.map((row) => [
      row.environment.id,
      environmentContentToResponse(row.latestVersion.content),
    ]),
  );
  return contracts.map((environment) => ({
    ...environment,
    content: contentById.get(environment.id) ?? {},
    assignedTo: assignments
      .filter((assignment) => assignment.environmentName === environment.name)
      .map(({ stepKey, stepKind, pipelines }) => ({
        stepKey,
        stepKind,
        pipelines,
      })),
    chatDefaults: chatDefaultsName === environment.name,
    stats: statsToContract(statsById.get(environment.id)),
  }));
};
