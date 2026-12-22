import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { getDb } from "@scarn/core/lib/db";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  type UpsertStepDefinitionInput,
  type UpsertStepDefinitionResult,
  upsertStepDefinitionInputSchema,
} from "../contracts/step-definition-contracts";
import { StepDefinitionEntity } from "../domain/step-definition-entity";
import { stepContent } from "../domain/step-content";
import {
  versionAuthorId,
  type VersionOriginInput,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import type { StepDefinitionRepo } from "./step-definition-repo";
import {
  assertStepConcurrencyGroupsExist,
  syncStepConcurrencyGroup,
} from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { stepDefinitionEntityToContract } from "./step-definition-contract-mapper";
import type { SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import {
  assertDirectWriteAllowed,
  takeOverSetupKey,
  takesOverSetupKeys,
} from "@scarn/core/pipeline-definitions/setup/application/take-over-setup-key";
import {
  type ResolveStepDefinitionTaskExecutionConfigDeps,
  resolveStepDefinitionTaskExecutionConfig,
} from "./resolve-step-definition-task-execution-config";

/**
 * Stores a step version; versions are immutable. When the key's latest
 * version with the input's status (builder drafts aside) has the same
 * content, that version is returned and nothing is written. Otherwise a new
 * version is inserted, numbered after every version of the key, builder
 * drafts included. The input's `version` is ignored. The new version
 * records `origin`, the acting user and the git commit and branch; an
 * unchanged push keeps the existing version's.
 *
 * A key a setup owns can be written by that setup (its `setupId`) or by a
 * push, which takes it over (`takenOverFrom`, setups-and-library decision
 * 17) even when the content is unchanged: the new version, if any, has no
 * `setup_id`. Anything else gets 409 `DEFINITION_OWNED_BY_SETUP` (decision
 * 19).
 */
export const upsertStepDefinition = async (
  input: UpsertStepDefinitionInput &
    Pick<VersionOriginInput, "origin"> & {
      /** The setup that owns the key; omitted means git-owned. */
      setupId?: UuidV7 | null | undefined;
    },
  {
    userAuthz,
    stepDefinitionRepo,
    concurrencyGroupRepo,
    taskExecutionConfigRepo,
    environmentRepo,
    setupRepo,
    timeProvider,
    dbExecutor,
  }: ResolveStepDefinitionTaskExecutionConfigDeps & {
    timeProvider: TimeProvider;
    userAuthz: UserAuthorizationService;
    stepDefinitionRepo: StepDefinitionRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    setupRepo: SetupRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<UpsertStepDefinitionResult> => {
  const parsedInput = upsertStepDefinitionInputSchema.parse(input);

  await userAuthz.requireProjectPermission({
    projectId: parsedInput.projectId,
    permission: "pipelines:write",
  });

  const allowSetupId = input.setupId ?? null;
  const ref = { definitionKind: "step", key: parsedInput.key } as const;
  const takeOver = async (tx: DbExecutor) =>
    takesOverSetupKeys(input.origin, allowSetupId)
      ? await takeOverSetupKey(
          parsedInput.projectId,
          ref,
          { setupRepo, timeProvider },
          tx,
        )
      : null;

  const run = async (tx: DbExecutor): Promise<UpsertStepDefinitionResult> => {
    await assertDirectWriteAllowed(
      parsedInput.projectId,
      ref,
      input.origin,
      { setupRepo },
      tx,
      { allowSetupId },
    );
    const now = timeProvider.now();
    const config = await resolveStepDefinitionTaskExecutionConfig(
      parsedInput,
      { taskExecutionConfigRepo, environmentRepo },
      tx,
    );
    const candidate = StepDefinitionEntity.create({
      projectId: parsedInput.projectId,
      key: parsedInput.key,
      name: parsedInput.name,
      description: parsedInput.description,
      prompt: parsedInput.prompt,
      version: 1,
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
      saveOutputs: parsedInput.saveOutputs,
      taskExecutionConfigId: config?.id ?? null,
      status: parsedInput.status,
      origin: input.origin,
      setupId: input.setupId ?? null,
      createdByUserId: versionAuthorId(userAuthz.actorId),
      gitCommit: parsedInput.gitCommit,
      gitBranch: parsedInput.gitBranch,
      createdAt: now,
      updatedAt: now,
    });

    const latestWithStatus = (
      await stepDefinitionRepo.listByKey(
        parsedInput.projectId,
        parsedInput.key,
        tx,
      )
    ).find((version) => version.status === candidate.status);
    if (
      latestWithStatus &&
      stepContent(latestWithStatus) === stepContent(candidate)
    ) {
      return {
        ...stepDefinitionEntityToContract(latestWithStatus, config),
        takenOverFrom: await takeOver(tx),
      };
    }

    await assertStepConcurrencyGroupsExist(candidate, concurrencyGroupRepo, tx);
    const highest = await stepDefinitionRepo.loadLatestVersionNumber(
      parsedInput.projectId,
      parsedInput.key,
      tx,
    );
    const persisted = await stepDefinitionRepo.create(
      StepDefinitionEntity.rehydrate({
        ...candidate.toJSON(),
        version: highest + 1,
      }),
      tx,
    );
    await syncStepConcurrencyGroup(
      persisted,
      now,
      { concurrencyGroupRepo, stepDefinitionRepo },
      tx,
    );
    return {
      ...stepDefinitionEntityToContract(persisted, config),
      takenOverFrom: await takeOver(tx),
    };
  };

  if (dbExecutor) {
    return await run(dbExecutor);
  }
  return await getDb().transaction(async (tx) => await run(tx));
};
