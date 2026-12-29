import type { z } from "zod";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { VersionOrigin } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import type { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import type { upsertStepDefinitionInputSchema } from "../contracts/step-definition-contracts";
import { StepDefinitionEntity } from "../domain/step-definition-entity";
import {
  type ResolveStepDefinitionTaskExecutionConfigDeps,
  resolveStepDefinitionTaskExecutionConfig,
} from "./resolve-step-definition-task-execution-config";

export type ParsedUpsertStepDefinitionInput = z.output<
  typeof upsertStepDefinitionInputSchema
>;

/** Who writes the version and when; not part of its content. */
export type StepDefinitionVersionProvenance = {
  origin: VersionOrigin;
  setupId: UuidV7 | null;
  createdByUserId: UuidV7 | null;
  now: Date;
};

/** The version a parsed step would store, numbered 1, run in `config`. */
export const buildStepDefinitionCandidate = (
  parsedInput: ParsedUpsertStepDefinitionInput,
  provenance: StepDefinitionVersionProvenance,
  config: TaskExecutionConfigEntity | null,
): StepDefinitionEntity =>
  StepDefinitionEntity.create({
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
    origin: provenance.origin,
    setupId: provenance.setupId,
    createdByUserId: provenance.createdByUserId,
    gitCommit: parsedInput.gitCommit,
    gitBranch: parsedInput.gitBranch,
    createdAt: provenance.now,
    updatedAt: provenance.now,
  });

/**
 * Checks a parsed step against its environment
 * (`resolveStepDefinitionTaskExecutionConfig`) and builds the version it
 * would store (`buildStepDefinitionCandidate`). Writes only what
 * `taskExecutionConfigRepo.findOrCreate` writes.
 */
export const prepareStepDefinitionVersion = async (
  parsedInput: ParsedUpsertStepDefinitionInput,
  provenance: StepDefinitionVersionProvenance,
  deps: ResolveStepDefinitionTaskExecutionConfigDeps,
  tx: DbExecutor,
): Promise<{
  candidate: StepDefinitionEntity;
  config: TaskExecutionConfigEntity | null;
}> => {
  const config = await resolveStepDefinitionTaskExecutionConfig(
    parsedInput,
    deps,
    tx,
  );
  return {
    candidate: buildStepDefinitionCandidate(parsedInput, provenance, config),
    config,
  };
};
