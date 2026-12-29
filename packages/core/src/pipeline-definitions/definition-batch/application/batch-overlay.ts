import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AutomationScope } from "@scarn/shared-core/automations";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import type { ConcurrencyGroupEntity } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import type {
  EnvironmentRepo,
  EnvironmentWithLatestVersion,
} from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import type { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";

/**
 * The definitions of a batch that passed their format checks, keyed as
 * their publish routes key them. Each replaces the stored definition with
 * the same key in the overlaid repos below.
 */
export type BatchDefinitions = {
  environments: Map<string, EnvironmentWithLatestVersion>;
  concurrencyGroups: Map<string, ConcurrencyGroupEntity>;
  automationScopes: Map<string, AutomationScope>;
};

/** Environments by name: the batch's, else the stored live ones. */
export const overlayEnvironmentRepo = (
  stored: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">,
  batch: BatchDefinitions,
): Pick<EnvironmentRepo, "findLiveWithLatestVersionByName"> => ({
  findLiveWithLatestVersionByName: async (
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ) =>
    batch.environments.get(name) ??
    (await stored.findLiveWithLatestVersionByName(projectId, name, dbExecutor)),
});

/** Named concurrency groups: the batch's, else the stored ones. */
export const overlayConcurrencyGroupRepo = (
  stored: Pick<ConcurrencyGroupRepo, "findNamedForShare">,
  batch: BatchDefinitions,
): Pick<ConcurrencyGroupRepo, "findNamedForShare"> => ({
  findNamedForShare: async (group, dbExecutor) => {
    const fromBatch = group.names.flatMap((name) => {
      const found = batch.concurrencyGroups.get(name);
      return found ? [found] : [];
    });
    const rest = group.names.filter(
      (name) => !batch.concurrencyGroups.has(name),
    );
    return [
      ...fromBatch,
      ...(rest.length === 0
        ? []
        : await stored.findNamedForShare(
            { projectId: group.projectId, names: rest },
            dbExecutor,
          )),
    ];
  },
});

/**
 * Task execution configs that are never written: `findOrCreate` keeps the
 * config in memory, and reads see it alongside the stored ones.
 */
export const dryTaskExecutionConfigRepo = (
  stored: TaskExecutionConfigRepo,
): TaskExecutionConfigRepo => {
  const created = new Map<UuidV7, TaskExecutionConfigEntity>();
  return {
    load: async (id, dbExecutor) =>
      created.get(id) ?? (await stored.load(id, dbExecutor)),
    loadMany: async (ids, dbExecutor) => [
      ...ids.flatMap((id) => {
        const found = created.get(id);
        return found ? [found] : [];
      }),
      ...(await stored.loadMany(
        ids.filter((id) => !created.has(id)),
        dbExecutor,
      )),
    ],
    findOrCreate: async (config) => {
      created.set(config.id, config);
      return await Promise.resolve(config);
    },
  };
};

/** Automation scopes by key, the batch's over the stored ones. */
export const overlayAutomationRepo = (
  stored: Pick<AutomationRepo, "scopesByKey">,
  batch: BatchDefinitions,
): Pick<AutomationRepo, "scopesByKey"> => ({
  scopesByKey: async (projectId, dbExecutor) => {
    const scopes = await stored.scopesByKey(projectId, dbExecutor);
    for (const [key, scope] of batch.automationScopes) scopes.set(key, scope);
    return scopes;
  },
});
