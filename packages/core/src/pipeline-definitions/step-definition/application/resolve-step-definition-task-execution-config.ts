import {
  findBaseBranchEnvProblems,
  repoCheckoutTemplate,
  type BaseBranchEnvVar,
} from "@scarn/shared-core/steps";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  type ResolveTaskExecutionConfigDeps,
  resolveTaskExecutionConfig,
} from "@scarn/core/tasks/task-execution-config/application/resolve-task-execution-config";
import type { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import {
  checkEnvironmentInputBindings,
  environmentInputBindingsError,
} from "@scarn/core/pipeline-definitions/environment/domain/check-environment-input-bindings";
import type { CreateStepDefinitionInput } from "../contracts/step-definition-contracts";
import { assertStepKindFitsRuntime } from "../domain/assert-step-kind-fits-runtime";
import {
  assertHealthChecksFitStepKind,
  assertToolCallFitsMcpServers,
} from "../domain/step-definition-entity";
import {
  RepoCheckoutInvalidError,
  StepEnvironmentNotFoundError,
} from "../domain/step-named-environment-errors";

/** What the resolver reads: the step input without its version. */
type StepDefinitionContentInput = Omit<CreateStepDefinitionInput, "version">;

export type ResolveStepDefinitionTaskExecutionConfigDeps =
  ResolveTaskExecutionConfigDeps & {
    environmentRepo: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">;
  };

/**
 * Checks a named environment against the project's latest version of it:
 * the name must exist and not be deleted, the step's input bindings must
 * fit its inputs (`checkEnvironmentInputBindings`), and `repo.baseBranch` or
 * `repo.sha` may only read its declared, non-secret vars.
 */
const assertNamedEnvironmentFits = async (
  input: StepDefinitionContentInput,
  { name, inputs }: { name: string; inputs?: Record<string, string> },
  environmentRepo: ResolveStepDefinitionTaskExecutionConfigDeps["environmentRepo"],
  dbExecutor: DbExecutor,
): Promise<void> => {
  const found = await environmentRepo.findLiveWithLatestVersionByName(
    parseUuidV7(input.projectId),
    name,
    dbExecutor,
  );
  if (!found) throw new StepEnvironmentNotFoundError(name);
  const bindingsError = environmentInputBindingsError(
    name,
    checkEnvironmentInputBindings(
      found.latestVersion.content.inputsSchemaJson,
      inputs,
      input.inputSchemaJson,
    ),
  );
  if (bindingsError !== null) throw bindingsError;
  assertRepoFitsVars(input, found.latestVersion.content.vars ?? [], name);
};

/**
 * Every `{{env.X}}` token in `repo.baseBranch` or `repo.sha` must name a declared,
 * non-secret var of the step's environment.
 */
const assertRepoFitsVars = (
  input: StepDefinitionContentInput,
  vars: readonly BaseBranchEnvVar[],
  environmentName?: string,
): void => {
  const checkout = repoCheckoutTemplate(input.repo);
  if (checkout === null) return;
  const [problem] = findBaseBranchEnvProblems(checkout.template, vars);
  if (problem !== undefined) {
    throw new RepoCheckoutInvalidError(
      checkout.field,
      problem,
      environmentName,
    );
  }
};

/**
 * Applies the step-kind rules to the step definition's runtime, checks a
 * named environment against its latest version, then turns its environment
 * and independent overrides into a task execution config row, or `null`
 * when nothing overrides the repo's config (D3). Call inside the
 * transaction that persists the step definition.
 */
export const resolveStepDefinitionTaskExecutionConfig = async (
  input: StepDefinitionContentInput,
  {
    taskExecutionConfigRepo,
    environmentRepo,
  }: ResolveStepDefinitionTaskExecutionConfigDeps,
  dbExecutor: DbExecutor,
): Promise<TaskExecutionConfigEntity | null> => {
  assertStepKindFitsRuntime(
    input.kind,
    input.environment?.kind === "inline"
      ? (input.environment.runtime ?? null)
      : null,
  );
  assertToolCallFitsMcpServers(
    input.kind,
    input.toolCallJson,
    Object.keys(input.opencodeMcpJson ?? {}),
  );
  if (input.environment?.kind === "named") {
    await assertNamedEnvironmentFits(
      input,
      input.environment,
      environmentRepo,
      dbExecutor,
    );
  } else {
    assertRepoFitsVars(
      input,
      input.environment?.kind === "inline"
        ? (input.environment.envJson ?? [])
        : [],
    );
  }

  const config = await resolveTaskExecutionConfig(
    {
      projectId: input.projectId,
      environment: input.environment,
      repo: input.repo,
      opencodeMcpJson: input.opencodeMcpJson,
      healthChecksJson: input.healthChecksJson,
    },
    { taskExecutionConfigRepo },
    dbExecutor,
  );
  assertHealthChecksFitStepKind(input.kind, config?.healthChecks);
  return config;
};
