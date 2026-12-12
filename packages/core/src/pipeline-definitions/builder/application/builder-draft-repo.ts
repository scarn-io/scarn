import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { VersionOrigin } from "../domain/version-origin";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AutomationVersionEntity } from "@scarn/core/pipeline-definitions/automation/domain/automation-version-entity";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";

/** The versions a builder session saved, by id, to make active. */
export type BuilderDraftIds = {
  stepIds: readonly UuidV7[];
  pipelineVersionIds: readonly UuidV7[];
  automationVersionIds: readonly UuidV7[];
};

/** A draft's reference to a pipeline or automation version, with its `base`. */
export type BuilderDraftDocumentRef = { versionId: UuidV7; base: number | null };

/** A draft's step: the step version it holds for `key`, with its `base`. */
export type BuilderDraftStepRef = {
  key: string;
  stepDefinitionId: UuidV7;
  base: number | null;
};

/** A row of a session's draft history, without what it holds. */
export type BuilderDraftHeader = {
  id: UuidV7;
  builderSessionId: UuidV7;
  number: number;
  savedByTaskRunId: UuidV7 | null;
  savedAt: Date | null;
  createdAt: Date;
};

/**
 * A draft of a builder session (ADR 0029 decision 21): the bundle a save
 * left the session holding, as references to versions.
 */
export type BuilderDraftRecord = BuilderDraftHeader & {
  steps: BuilderDraftStepRef[];
  pipeline: BuilderDraftDocumentRef | null;
  automation: BuilderDraftDocumentRef | null;
};

/** The versions a draft references, loaded. */
export type BuilderDraftVersions = {
  steps: StepDefinitionEntity[];
  pipeline: PipelineGraphVersionEntity | null;
  automation: AutomationVersionEntity | null;
};

/** Where the task run that saved a draft ran: its machine, as last reported. */
export type BuilderDrafter = {
  machineName: string;
  providerIds: string[];
  defaultModel: string | null;
};

/**
 * The versions a builder session (a designer chat) saved (ADR 0029): its
 * drafts, and the ones Save made active, which keep the session.
 */
export interface BuilderDraftRepo {
  /**
   * The session's newest pipeline version, draft or active; of one pipeline
   * when `pipelineGraphId` is given.
   */
  findLatestPipelineVersion(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
    pipelineGraphId?: UuidV7,
  ): Promise<PipelineGraphVersionEntity | null>;
  /**
   * The session's newest automation version, draft or active; of one
   * automation when `automationId` is given.
   */
  findLatestAutomationVersion(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
    automationId?: UuidV7,
  ): Promise<AutomationVersionEntity | null>;
  /** The session's highest-numbered version of each step key, in key order. */
  listLatestSteps(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<StepDefinitionEntity[]>;
  /** The session's highest-numbered draft. */
  findLatestDraft(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDraftRecord | null>;
  findDraft(
    builderSessionId: UuidV7,
    number: number,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDraftRecord | null>;
  /** The session's drafts, oldest first. */
  listDrafts(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDraftHeader[]>;
  insertDraft(draft: BuilderDraftRecord, dbExecutor: DbExecutor): Promise<void>;
  /** Records that Save made the draft the session's saved state. */
  markDraftSaved(
    draftId: UuidV7,
    savedAt: Date,
    dbExecutor: DbExecutor,
  ): Promise<void>;
  loadDraftVersions(
    draft: BuilderDraftRecord,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDraftVersions>;
  /**
   * The machine the task run was claimed on; null when its worker sent no
   * machine or the machine has since been removed.
   */
  findDrafter(
    taskRunId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDrafter | null>;
  /**
   * Makes these drafts active; versions that are already active are left as
   * they are. With `setupId`, the steps it activates are owned by that setup;
   * with `origin`, the versions it activates record it.
   */
  activate(
    ids: BuilderDraftIds,
    dbExecutor: DbExecutor,
    options?: { setupId?: UuidV7 | null; origin?: VersionOrigin | null },
  ): Promise<void>;
  /**
   * Deletes the session's draft history and every draft version it saved. Versions Save made active stay,
   * and lose their session when the conversation is deleted.
   */
  deleteBySession(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<void>;
}
