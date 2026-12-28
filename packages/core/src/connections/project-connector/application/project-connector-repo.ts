import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectConnectorEntity } from "../domain/project-connector-entity";

/** What `replaceForPush` changed besides the connectors it was given. */
export type ProjectConnectorReplaceResult = {
  /** Every stored connector id the push doesn't contain, orphaned before or now. */
  orphanedConnectorIds: string[];
};

/** A project's project connectors (ADR 0041), one row per connector id. */
export interface ProjectConnectorRepo {
  /**
   * The project's connectors by connector id, orphaned or not. Unreadable
   * rows are logged and left out. With `lockForPush`, first takes the
   * project's push lock for the caller's transaction, so two pushes of one
   * project replace its connectors one after the other.
   */
  listByProject(
    projectId: UuidV7,
    options?: { lockForPush?: boolean },
    dbExecutor?: DbExecutor,
  ): Promise<ProjectConnectorEntity[]>;
  /** The connector with id `id`; an unreadable row throws `PROJECT_CONNECTOR_ROW_UNREADABLE`. */
  findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectConnectorEntity | null>;
  /**
   * The project's connector `connectorId`, orphaned or not; an unreadable
   * row throws `PROJECT_CONNECTOR_ROW_UNREADABLE`.
   */
  findByConnectorId(
    projectId: UuidV7,
    connectorId: string,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectConnectorEntity | null>;
  /**
   * Writes a push's connectors: inserts or overwrites each of `pushed` by
   * its connector id, and sets `orphaned_at` to `now` on every other
   * connector of the project that isn't orphaned already.
   */
  replaceForPush(
    input: {
      projectId: UuidV7;
      pushed: readonly ProjectConnectorEntity[];
      now: Date;
    },
    dbExecutor: DbExecutor,
  ): Promise<ProjectConnectorReplaceResult>;
}
