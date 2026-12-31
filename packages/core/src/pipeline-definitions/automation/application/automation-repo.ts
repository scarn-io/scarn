import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AutomationScope } from "@scarn/shared-core/automations";
import type { AutomationEntity } from "../domain/automation-entity";
import type { AutomationVersionEntity } from "../domain/automation-version-entity";

/** An automation with its latest active version (null only before the first publish completes). */
export type ResolvedAutomation = {
  automation: AutomationEntity;
  latestVersion: AutomationVersionEntity | null;
};

export type AutomationRepo = {
  findByKey(
    projectId: UuidV7,
    key: string,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEntity | null>;
  /** Loads the automation with `SELECT … FOR UPDATE`, serialising publishes. */
  lockByKey(
    projectId: UuidV7,
    key: string,
    dbExecutor: DbExecutor,
  ): Promise<AutomationEntity | null>;
  loadMany(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEntity[]>;
  /**
   * Every live automation in the project with its latest active version, in
   * key order; one with only builder drafts is left out.
   */
  listByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ResolvedAutomation[]>;
  /** Enabled, live project automations with their latest active version, in key order. */
  listEnabledProjectAutomations(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ResolvedAutomation[]>;
  /** The scope of every automation in the project, by key. */
  scopesByKey(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Map<string, AutomationScope>>;
  /** Inserts the automation, or returns null when the project already has one with this key. */
  insert(
    automation: AutomationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEntity | null>;
  update(
    automation: AutomationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationEntity>;
  /** The highest-numbered active version; drafts are skipped. */
  loadLatestActiveVersion(
    automationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationVersionEntity | null>;
  /**
   * Like `loadLatestActiveVersion`, but null when that version's stored
   * document is unreadable, for writes that must still work on such an
   * automation: publishing over it and disabling it.
   */
  loadLatestActiveVersionIfReadable(
    automationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationVersionEntity | null>;
  /** The highest version number in use, drafts included; 0 when none. */
  loadLatestVersionNumber(
    automationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
  insertVersion(
    version: AutomationVersionEntity,
    dbExecutor?: DbExecutor,
  ): Promise<AutomationVersionEntity>;
};
