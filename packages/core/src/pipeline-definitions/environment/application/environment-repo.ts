import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StepDefinitionKind } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-terms";
import type { EnvironmentEntity } from "../domain/environment-entity";
import type { EnvironmentVersionEntity } from "../domain/environment-version-entity";

export type EnvironmentWithLatestVersion = {
  environment: EnvironmentEntity;
  latestVersion: EnvironmentVersionEntity;
};

export type EnvironmentWithVersion = {
  environment: EnvironmentEntity;
  version: EnvironmentVersionEntity;
};

/** An active step key whose environment names `environmentName`. */
export type EnvironmentStepAssignment = {
  environmentName: string;
  stepKey: string;
  stepKind: StepDefinitionKind;
  /** Unarchived pipelines whose current version pins the step. */
  pipelines: { id: UuidV7; name: string }[];
};

/** One environment's runs across all its versions; see `listRunStats`. */
export type EnvironmentRunStats = {
  environmentId: UuidV7;
  runningNow: number;
  runs7d: number;
  /** The median over every sample, however few. */
  p50StartMs: number | null;
  startSamples: number;
};

export type EnvironmentRepo = {
  /** The environment named `name`, deleted or not. */
  findByName(
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentEntity | null>;
  /**
   * Locks the environment named `name` for the caller's transaction,
   * inserting `candidate` first when the project has none by that name.
   */
  lockOrCreate(
    candidate: EnvironmentEntity,
    dbExecutor: DbExecutor,
  ): Promise<EnvironmentEntity>;
  save(
    environment: EnvironmentEntity,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentEntity>;
  /** Every environment that isn't deleted, by name, with its latest version. */
  listLiveWithLatestVersion(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentWithLatestVersion[]>;
  /**
   * The live (not deleted) environment named `name` with its latest version,
   * holding a share lock on the environment row for the caller's transaction.
   */
  findLiveWithLatestVersionByName(
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentWithLatestVersion | null>;
  /** The version with id `versionId`, with its environment, deleted or not. */
  findVersionById(
    versionId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentWithVersion | null>;
  loadVersion(
    environmentId: UuidV7,
    version: number,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentVersionEntity | null>;
  insertVersion(
    version: EnvironmentVersionEntity,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentVersionEntity>;
  /** Keys of the project's non-archived step definitions whose environment is `{ kind: "named", name }`. */
  listActiveStepKeysUsing(
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ): Promise<string[]>;
  /** Chat config sources naming it: `project` when the project's chat defaults do. */
  listChatConfigsUsing(
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ): Promise<string[]>;
  /** Every active step key naming a named environment, with the active pipelines pinning it. */
  listStepAssignments(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentStepAssignment[]>;
  /** The environment name the project's chat defaults use, if any. */
  findChatDefaultsEnvironmentName(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<string | null>;
  /**
   * Per environment with runs: runs live at `now` (any age), and runs
   * created at or after `since` with their start-time median and samples.
   */
  listRunStats(
    projectId: UuidV7,
    window: { now: Date; since: Date },
    dbExecutor?: DbExecutor,
  ): Promise<EnvironmentRunStats[]>;
};
