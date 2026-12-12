import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/**
 * A library pick in a builder session (setups-and-library decision 33): the
 * entry, options and base key `build` ran with, and the draft it saved.
 */
export type BuilderLibraryPick = {
  id: UuidV7;
  builderSessionId: UuidV7;
  builderDraftId: UuidV7;
  /** `<publisher>/<key>`. */
  entryRef: string;
  /** The `@scarn/sdk` version that built it. */
  resolvedVersion: string;
  options: AnyJsonValue;
  baseKey: string;
  buildHash: string;
  createdAt: Date;
};

/** A session's library picks; rows are never updated. */
export interface BuilderLibraryPickRepo {
  insert(pick: BuilderLibraryPick, dbExecutor: DbExecutor): Promise<void>;
  /** The session's picks, newest first; unreadable rows are skipped. */
  listBySession(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<BuilderLibraryPick[]>;
  /** The session's newest pick whose build has this hash. */
  findNewestByBuildHash(
    builderSessionId: UuidV7,
    buildHash: string,
    dbExecutor: DbExecutor,
  ): Promise<BuilderLibraryPick | null>;
}
