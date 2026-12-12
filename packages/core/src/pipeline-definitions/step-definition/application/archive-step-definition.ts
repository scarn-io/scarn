import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  getStepDefinitionInputSchema,
  type GetStepDefinitionInput,
  type StepDefinitionContract,
} from "../contracts/step-definition-contracts";
import type { StepDefinitionRepo } from "./step-definition-repo";
import { syncStepConcurrencyGroup } from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import {
  type StepDefinitionContractDeps,
  loadStepDefinitionContract,
} from "./load-step-definition-contracts";
import type { SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import { assertKeysNotOwnedBySetup } from "@scarn/core/pipeline-definitions/setup/application/setup-ownership-guard";

export const archiveStepDefinition = async (
  input: GetStepDefinitionInput,
  {
    userAuthz,
    stepDefinitionRepo,
    concurrencyGroupRepo,
    taskExecutionConfigRepo,
    setupRepo,
    timeProvider,
    dbExecutor,
  }: StepDefinitionContractDeps & {
    userAuthz: UserAuthorizationService;
    stepDefinitionRepo: StepDefinitionRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    setupRepo: SetupRepo;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<StepDefinitionContract, ResourceNotFoundError>> => {
  const stepDefinitionId = getStepDefinitionInputSchema.parse(input);
  const existingStepDefinition = await stepDefinitionRepo.load(
    stepDefinitionId,
    dbExecutor,
  );

  if (!existingStepDefinition) {
    return Result.err(
      new ResourceNotFoundError("Step definition", stepDefinitionId),
    );
  }

  await userAuthz.requireProjectPermission({
    projectId: existingStepDefinition.projectId,
    permission: "pipelines:write",
  });

  const archive = async (tx: DbExecutor) => {
    await assertKeysNotOwnedBySetup(
      existingStepDefinition.projectId,
      [{ definitionKind: "step", key: existingStepDefinition.key }],
      { setupRepo },
      tx,
    );
    const now = timeProvider.now();
    const archived = await stepDefinitionRepo.save(
      existingStepDefinition.archive(now),
      tx,
    );
    await syncStepConcurrencyGroup(
      archived,
      now,
      { concurrencyGroupRepo, stepDefinitionRepo },
      tx,
    );
    return archived;
  };
  const archivedStepDefinition = dbExecutor
    ? await archive(dbExecutor)
    : await getDb().transaction(archive);

  return Result.ok(
    await loadStepDefinitionContract(
      archivedStepDefinition,
      { taskExecutionConfigRepo },
      dbExecutor,
    ),
  );
};
