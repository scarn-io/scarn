import { and, desc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { builderLibraryPicks } from "@scarn/core/lib/db/schema";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import {
  CURRENT_LIBRARY_PICK_SCHEMA_VERSION,
  readStoredLibraryPickOptions,
} from "../contracts/library-pick-options-stored";
import type {
  BuilderLibraryPick,
  BuilderLibraryPickRepo,
} from "../application/builder-library-pick-repo";

type BuilderLibraryPickRow = typeof builderLibraryPicks.$inferSelect;

/** Reads a `builder_library_picks` row through the `options_json` stored reader. */
export const readLibraryPickRow = (
  row: BuilderLibraryPickRow,
): StoredReadResult<BuilderLibraryPick> => {
  const read = readStoredLibraryPickOptions(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  return {
    success: true,
    value: {
      id: parseUuidV7(row.id),
      builderSessionId: parseUuidV7(row.builderSessionId),
      builderDraftId: parseUuidV7(row.builderDraftId),
      entryRef: row.entryRef,
      resolvedVersion: row.resolvedVersion,
      options: read.value.options,
      baseKey: row.baseKey,
      buildHash: row.buildHash,
      createdAt: row.createdAt,
    },
  };
};

/** A row that does not read is a persistence fault: this code wrote it. */
export const libraryPickFromRow = (
  row: BuilderLibraryPickRow,
): BuilderLibraryPick => {
  const read = readLibraryPickRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `builder library pick ${row.id} is unreadable: ${read.reason}`,
      "BUILDER_LIBRARY_PICKS_ROW_UNREADABLE",
    );
  }
  return read.value;
};

const newestFirst = [
  desc(builderLibraryPicks.createdAt),
  desc(builderLibraryPicks.id),
];

export class DrizzleBuilderLibraryPickRepo implements BuilderLibraryPickRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  async insert(pick: BuilderLibraryPick, dbExecutor: DbExecutor) {
    await dbExecutor.insert(builderLibraryPicks).values({
      id: pick.id,
      builderSessionId: pick.builderSessionId,
      builderDraftId: pick.builderDraftId,
      entryRef: pick.entryRef,
      resolvedVersion: pick.resolvedVersion,
      optionsJson: pick.options,
      schemaVersion: CURRENT_LIBRARY_PICK_SCHEMA_VERSION,
      baseKey: pick.baseKey,
      buildHash: pick.buildHash,
      createdAt: pick.createdAt,
    });
  }

  async listBySession(builderSessionId: UuidV7, dbExecutor: DbExecutor) {
    const rows = await dbExecutor
      .select()
      .from(builderLibraryPicks)
      .where(eq(builderLibraryPicks.builderSessionId, builderSessionId))
      .orderBy(...newestFirst);
    return readRowsSkippingUnreadable(
      rows,
      readLibraryPickRow,
      this.logger,
      (row) => ({ table: "builder_library_picks", id: row.id }),
    );
  }

  async findNewestByBuildHash(
    builderSessionId: UuidV7,
    buildHash: string,
    dbExecutor: DbExecutor,
  ) {
    const [row] = await dbExecutor
      .select()
      .from(builderLibraryPicks)
      .where(
        and(
          eq(builderLibraryPicks.builderSessionId, builderSessionId),
          eq(builderLibraryPicks.buildHash, buildHash),
        ),
      )
      .orderBy(...newestFirst)
      .limit(1);
    return row ? libraryPickFromRow(row) : null;
  }
}
