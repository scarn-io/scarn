import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { automationDocumentSchema } from "@scarn/shared-core/automations";
import {
  prepareAutomationVersion,
  type PrepareAutomationVersionDeps,
} from "@scarn/core/pipeline-definitions/automation/application/publish-automation";
import { assertStepConcurrencyGroupsExist } from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import { preparePipelineVersion } from "@scarn/core/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import { CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION } from "@scarn/core/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-version-stored";
import { PipelineGraphEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-entity";
import { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import { prepareStepDefinitionVersion } from "@scarn/core/pipeline-definitions/step-definition/application/prepare-step-definition-version";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import { versionAuthorId } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  validateDefinitionsInputSchema,
  type DefinitionIssue,
  type ParsedDefinitionBatch,
  type ValidateDefinitionsInput,
  type ValidateDefinitionsResult,
} from "../contracts/definition-batch-contracts";
import {
  dryTaskExecutionConfigRepo,
  overlayAutomationRepo,
  overlayConcurrencyGroupRepo,
  overlayEnvironmentRepo,
  type BatchDefinitions,
} from "./batch-overlay";
import { checkBatchFormats, type CheckedFormats } from "./check-batch-formats";
import { issuesOfThrown, refusalIssues } from "./definition-issues";

export type ValidateDefinitionsDeps = PrepareAutomationVersionDeps & {
  userAuthz: UserAuthorizationService;
  environmentRepo: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">;
  taskExecutionConfigRepo: TaskExecutionConfigRepo;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

type Overlaid = Omit<ValidateDefinitionsDeps, "userAuthz" | "dbExecutor">;

/**
 * Checks each well-formed batch step against its environment and named
 * concurrency groups, as upserting it does. Returns the active versions the
 * steps would store, for pipelines and automations to use.
 */
const checkSteps = async (
  steps: CheckedFormats["steps"],
  actorId: UuidV7,
  deps: Overlaid,
  issues: DefinitionIssue[],
  tx: DbExecutor,
): Promise<StepDefinitionEntity[]> => {
  const candidates: StepDefinitionEntity[] = [];
  for (const { target, parsed } of steps) {
    const prepared = await issuesOfThrown(target, async () => {
      const { candidate } = await prepareStepDefinitionVersion(
        parsed,
        {
          origin: "push",
          setupId: null,
          createdByUserId: versionAuthorId(actorId),
          now: deps.timeProvider.now(),
        },
        deps,
        tx,
      );
      await assertStepConcurrencyGroupsExist(
        candidate,
        deps.concurrencyGroupRepo,
        tx,
      );
      return candidate;
    });
    if (!prepared.ok) {
      issues.push(...prepared.issues);
      continue;
    }
    if (prepared.value.status === "active") candidates.push(prepared.value);
  }
  return candidates;
};

/**
 * Validates each batch pipeline against the step catalog, with the batch's
 * steps over the stored ones (`preparePipelineVersion`, as publishing
 * does). Returns the versions the valid ones would store, by key.
 */
const checkPipelines = async (
  projectId: UuidV7,
  pipelines: ParsedDefinitionBatch["pipelines"],
  steps: readonly StepDefinitionEntity[],
  deps: Overlaid,
  issues: DefinitionIssue[],
  tx: DbExecutor,
): Promise<Map<string, PipelineGraphVersionEntity>> => {
  const versions = new Map<string, PipelineGraphVersionEntity>();
  for (const { key, document } of pipelines) {
    const target = { kind: "pipeline", key, at: ["document"] } as const;
    const handle = PipelineGraphEntity.create({
      projectId,
      key,
      name: key,
    });
    const prepared = await issuesOfThrown(
      target,
      async () =>
        await preparePipelineVersion(handle, document, deps, tx, steps),
    );
    if (!prepared.ok) {
      issues.push(...prepared.issues);
      continue;
    }
    if (!prepared.value.ok) {
      issues.push(...refusalIssues(target, prepared.value.error));
      continue;
    }
    const {
      document: valid,
      steps: pinned,
      contentHash,
    } = prepared.value.value;
    versions.set(
      key,
      PipelineGraphVersionEntity.create({
        pipelineGraphId: handle.id,
        version: 1,
        definitionJson: valid,
        schemaVersion: CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION,
        contentHash,
        steps: pinned,
      }),
    );
  }
  return versions;
};

/**
 * Validates each batch automation against its targets, with the batch's
 * steps and pipelines over the stored ones (`prepareAutomationVersion`, as
 * publishing does).
 */
const checkAutomations = async (
  projectId: UuidV7,
  automations: ParsedDefinitionBatch["automations"],
  overrides: {
    steps: readonly StepDefinitionEntity[];
    pipelines: ReadonlyMap<string, PipelineGraphVersionEntity>;
  },
  deps: Overlaid,
  issues: DefinitionIssue[],
  tx: DbExecutor,
) => {
  for (const { key, document } of automations) {
    const target = { kind: "automation", key, at: ["document"] } as const;
    const prepared = await issuesOfThrown(
      target,
      async () =>
        await prepareAutomationVersion(
          projectId,
          key,
          document,
          deps,
          tx,
          overrides,
        ),
    );
    if (!prepared.ok) {
      issues.push(...prepared.issues);
    } else if (!prepared.value.ok) {
      issues.push(...refusalIssues(target, prepared.value.error));
    }
  }
};

/**
 * `POST /projects/:projectId/definitions/validate`: checks the definitions
 * a push is about to publish, as their publish routes would, and writes
 * nothing. Each item is checked against its format; the well-formed ones
 * are then checked against the project's stored definitions with the batch
 * laid over them (a batch item replaces the stored one with its key):
 * steps against environments and concurrency groups, pipelines against
 * steps, automations against pipelines and steps. Write-time refusals
 * (setup ownership, archived pipelines, scope changes, schedule limits) are
 * left to the publish routes. Requires `pipelines:write`, like the rest of
 * push.
 */
export const validateDefinitions = async (
  input: ValidateDefinitionsInput,
  { userAuthz, dbExecutor, ...stored }: ValidateDefinitionsDeps,
): Promise<ValidateDefinitionsResult> => {
  const { projectId, ...batch } = validateDefinitionsInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
  });
  const formats = checkBatchFormats(projectId, batch, {
    actorId: userAuthz.actorId,
    now: stored.timeProvider.now(),
  });
  const issues = [...formats.issues];
  const overlay: BatchDefinitions = {
    environments: formats.environments,
    concurrencyGroups: formats.concurrencyGroups,
    automationScopes: new Map(
      batch.automations.flatMap(({ key, document }) => {
        const scope = automationDocumentSchema.safeParse(document).data?.scope;
        return scope === undefined ? [] : [[key, scope] as const];
      }),
    ),
  };
  const deps: Overlaid = {
    ...stored,
    environmentRepo: overlayEnvironmentRepo(stored.environmentRepo, overlay),
    concurrencyGroupRepo: overlayConcurrencyGroupRepo(
      stored.concurrencyGroupRepo,
      overlay,
    ),
    automationRepo: overlayAutomationRepo(stored.automationRepo, overlay),
    taskExecutionConfigRepo: dryTaskExecutionConfigRepo(
      stored.taskExecutionConfigRepo,
    ),
  };

  const run = async (tx: DbExecutor): Promise<ValidateDefinitionsResult> => {
    const steps = await checkSteps(
      formats.steps,
      userAuthz.actorId,
      deps,
      issues,
      tx,
    );
    const pipelines = await checkPipelines(
      projectId,
      batch.pipelines,
      steps,
      deps,
      issues,
      tx,
    );
    await checkAutomations(
      projectId,
      batch.automations,
      { steps, pipelines },
      deps,
      issues,
      tx,
    );
    return { valid: issues.length === 0, issues };
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
