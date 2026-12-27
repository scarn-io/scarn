import { environmentRuntimeReadSchema } from "@scarn/sdk/environment";
import {
  summarizeNode,
  type StepSummary,
  type StepSummaryRuntime,
} from "@scarn/sdk/contracts/pipeline-document";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import { loadStepDefinitionContracts } from "@scarn/core/pipeline-definitions/step-definition/application/load-step-definition-contracts";
import type { StepDefinitionContract } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  pipelineVersionRefInputSchema,
  type PipelineVersionRefInput,
} from "../contracts/pipeline-graph-contracts";
import type { PipelineGraphRepo } from "./pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "./pipeline-graph-version-repo";

type ListStepSummariesDeps = {
  userAuthz: UserAuthorizationService;
  pipelineGraphRepo: PipelineGraphRepo;
  pipelineGraphVersionRepo: PipelineGraphVersionRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  taskExecutionConfigRepo: TaskExecutionConfigRepo;
  environmentRepo: EnvironmentRepo;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * The card-footer summary of every step node in one published version:
 * where its pinned step definition runs and which connectors it mounts.
 * `nodeId` is the node's key in the document's `nodes`, which is the graph's
 * node id. Wait, succeed and fail nodes have no step definition and get no
 * summary. A node that chooses its environment (ADR 0039) is summarized in
 * that environment, with `override` naming the step's own. A named
 * environment resolves to its latest live version's runtime, or `null` when
 * the project no longer has it.
 */
export const listStepSummaries = async (
  input: PipelineVersionRefInput,
  {
    userAuthz,
    pipelineGraphRepo,
    pipelineGraphVersionRepo,
    stepDefinitionRepo,
    taskExecutionConfigRepo,
    environmentRepo,
    dbExecutor,
  }: ListStepSummariesDeps,
): Promise<Result<StepSummary[], ResourceNotFoundError>> => {
  const parsed = pipelineVersionRefInputSchema.parse(input);
  const handle = await pipelineGraphRepo.loadHandle(
    parsed.pipelineDefinitionId,
    dbExecutor,
  );
  if (!handle) {
    return Result.err(
      new ResourceNotFoundError("Pipeline graph", parsed.pipelineDefinitionId),
    );
  }
  await userAuthz.requireProjectPermission({
    projectId: handle.projectId,
    permission: "executions:read",
  });
  const version = await pipelineGraphVersionRepo.loadByNumber(
    handle.id,
    parsed.version,
    dbExecutor,
  );
  if (!version) {
    return Result.err(
      new ResourceNotFoundError(
        "Pipeline graph version",
        `${handle.key}@${String(parsed.version)}`,
      ),
    );
  }

  const stepDefinitions = await stepDefinitionRepo.loadMany(
    version.steps.map((step) => step.stepDefinitionId),
    dbExecutor,
  );
  const contracts = await loadStepDefinitionContracts(
    stepDefinitions,
    { taskExecutionConfigRepo },
    dbExecutor,
  );
  const stepByKey = new Map<string, StepDefinitionContract>(
    contracts.map((contract) => [contract.key, contract]),
  );
  const stepNodes = Object.entries(version.definitionJson.nodes).flatMap(
    ([nodeId, node]) => {
      if (node.kind !== "step") return [];
      const step = stepByKey.get(node.step);
      return step ? [{ nodeId, environment: node.environment, step }] : [];
    },
  );
  const resolveNamed = await namedEnvironmentResolver(
    handle.projectId,
    stepNodes.some(
      ({ environment, step }) =>
        step.kind !== "mcp_tool" &&
        (environment !== undefined || step.environment?.kind === "named"),
    ),
    environmentRepo,
    dbExecutor,
  );

  return Result.ok(
    stepNodes.map(({ step, ...node }) =>
      summarizeNode(node, step, resolveNamed),
    ),
  );
};

const namedEnvironmentResolver = async (
  projectId: UuidV7,
  usesNamed: boolean,
  environmentRepo: EnvironmentRepo,
  dbExecutor: DbExecutor | undefined,
): Promise<(name: string) => StepSummaryRuntime | null> => {
  if (!usesNamed) return () => null;
  const environments = await environmentRepo.listLiveWithLatestVersion(
    projectId,
    dbExecutor,
  );
  const runtimeByName = new Map<string, StepSummaryRuntime | null>(
    environments.map(({ environment, latestVersion }) => {
      const runtime = environmentRuntimeReadSchema.safeParse(
        latestVersion.content.runtime,
      );
      return [environment.name, runtime.success ? runtime.data : null];
    }),
  );
  return (name) => runtimeByName.get(name) ?? null;
};
