import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { getDb } from "@scarn/core/lib/db";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  type StepDefinitionContract,
  type UpsertStepDefinitionInput,
  upsertStepDefinitionInputSchema,
} from "../contracts/step-definition-contracts";
import { StepDefinitionEntity } from "../domain/step-definition-entity";
import type { StepDefinitionRepo } from "./step-definition-repo";
import {
  assertStepConcurrencyGroupsExist,
  syncStepConcurrencyGroup,
} from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { stepDefinitionEntityToContract } from "./step-definition-contract-mapper";
import {
  type ResolveStepDefinitionTaskExecutionConfigDeps,
  resolveStepDefinitionTaskExecutionConfig,
} from "./resolve-step-definition-task-execution-config";

export const upsertStepDefinition = async (
  input: UpsertStepDefinitionInput,
  {
    userAuthz,
    stepDefinitionRepo,
    concurrencyGroupRepo,
    taskExecutionConfigRepo,
    environmentRepo,
    timeProvider,
    dbExecutor,
  }: ResolveStepDefinitionTaskExecutionConfigDeps & {
    timeProvider: TimeProvider;
    userAuthz: UserAuthorizationService;
    stepDefinitionRepo: StepDefinitionRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<StepDefinitionContract> => {
  const parsedInput = upsertStepDefinitionInputSchema.parse(input);

  await userAuthz.requireProjectPermission({
    projectId: parsedInput.projectId,
    permission: "pipelines:write",
  });

  const run = async (tx: DbExecutor) => {
    const now = timeProvider.now();
    const existing = await stepDefinitionRepo.findByKey(
      parsedInput.projectId,
      parsedInput.key,
      tx,
    );
    const config = await resolveStepDefinitionTaskExecutionConfig(
      parsedInput,
      { taskExecutionConfigRepo, environmentRepo },
      tx,
    );
    const toContract = (
      persisted: Awaited<ReturnType<StepDefinitionRepo["save"]>>,
    ) => stepDefinitionEntityToContract(persisted, config);

    if (!existing) {
      const created = StepDefinitionEntity.create({
        projectId: parsedInput.projectId,
        key: parsedInput.key,
        name: parsedInput.name,
        description: parsedInput.description,
        prompt: parsedInput.prompt,
        version: parsedInput.version,
        kind: parsedInput.kind,
        entrypointJson: parsedInput.entrypointJson,
        toolCallJson: parsedInput.toolCallJson,
        inputSchemaJson: parsedInput.inputSchemaJson,
        resultSchemaJson: parsedInput.resultSchemaJson,
        errors: parsedInput.errors,
        retry: parsedInput.retry,
        grants: parsedInput.grants,
        maxTurns: parsedInput.maxTurns,
        concurrency: parsedInput.concurrency,
        concurrencyGroups: parsedInput.concurrencyGroups,
        logArchive: parsedInput.logs?.archive,
        grantRequests: parsedInput.grantRequests,
        taskExecutionConfigId: config?.id ?? null,
        status: parsedInput.status,
        createdAt: now,
        updatedAt: now,
      });
      await assertStepConcurrencyGroupsExist(created, concurrencyGroupRepo, tx);
      const persisted = await stepDefinitionRepo.create(created, tx);
      await syncStepConcurrencyGroup(
        persisted,
        now,
        { concurrencyGroupRepo, stepDefinitionRepo },
        tx,
      );
      return toContract(persisted);
    }

    const updated = existing.update({
      projectId: parsedInput.projectId,
      key: parsedInput.key,
      name: parsedInput.name,
      description: parsedInput.description,
      prompt: parsedInput.prompt,
      version: parsedInput.version,
      kind: parsedInput.kind,
      entrypointJson: parsedInput.entrypointJson,
      toolCallJson: parsedInput.toolCallJson,
      inputSchemaJson: parsedInput.inputSchemaJson,
      resultSchemaJson: parsedInput.resultSchemaJson,
      errors: parsedInput.errors,
      retry: parsedInput.retry,
      grants: parsedInput.grants,
      maxTurns: parsedInput.maxTurns,
      concurrency: parsedInput.concurrency,
      concurrencyGroups: parsedInput.concurrencyGroups,
      logArchive: parsedInput.logs?.archive,
      grantRequests: parsedInput.grantRequests,
      taskExecutionConfigId: config?.id ?? null,
      status: parsedInput.status,
      updatedAt: now,
    });
    await assertStepConcurrencyGroupsExist(updated, concurrencyGroupRepo, tx);
    const persisted = await stepDefinitionRepo.save(updated, tx);
    await syncStepConcurrencyGroup(
      persisted,
      now,
      { concurrencyGroupRepo, stepDefinitionRepo },
      tx,
    );
    return toContract(persisted);
  };

  if (dbExecutor) {
    return await run(dbExecutor);
  }
  return await getDb().transaction(async (tx) => await run(tx));
};
