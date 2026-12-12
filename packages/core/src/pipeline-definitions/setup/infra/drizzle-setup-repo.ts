import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  parseNullableUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { setupKeys, setups } from "@scarn/core/lib/db/schema";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import {
  CURRENT_SETUP_SCHEMA_VERSION,
  readStoredSetupOptions,
} from "../contracts/setup-options-stored";
import type {
  SetupKeyOwner,
  SetupKeyRef,
  SetupRepo,
} from "../application/setup-repo";
import {
  rehydrateSetup,
  type SetupEntity,
  type SetupKey,
} from "../domain/setup-entity";

type SetupRow = typeof setups.$inferSelect;
type SetupKeyRow = typeof setupKeys.$inferSelect;

/** Reads a `setups` row through the `options_json` stored reader. */
export const readSetupRow = (row: SetupRow): StoredReadResult<SetupEntity> => {
  const read = readStoredSetupOptions(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  const setup = rehydrateSetup({
    id: parseUuidV7(row.id),
    projectId: parseUuidV7(row.projectId),
    kind: read.value.kind,
    key: row.key,
    entryRef: row.entryRef,
    versionSpec: row.versionSpec,
    resolvedVersion: row.resolvedVersion,
    options: read.value.kind === "library" ? read.value.options : undefined,
    conversationId: parseNullableUuidV7(row.conversationId),
    state: row.state,
    createdByUserId: parseNullableUuidV7(row.createdByUserId),
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
  return "unreadable" in setup
    ? { success: false, reason: setup.unreadable }
    : { success: true, value: setup };
};

/** A row that does not read is a persistence fault: this code wrote it. */
export const setupFromRow = (row: SetupRow): SetupEntity => {
  const read = readSetupRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `setup ${row.id} is unreadable: ${read.reason}`,
      "SETUPS_ROW_UNREADABLE",
    );
  }
  return read.value;
};

const setupKeyFromRow = (row: SetupKeyRow): SetupKey => ({
  setupId: parseUuidV7(row.setupId),
  definitionKind: row.definitionKind,
  key: row.key,
  ownedSince: row.ownedSince,
  ownedUntil: row.ownedUntil,
});

const toValues = (setup: SetupEntity) => {
  const row = setup.toRow();
  return {
    kind: row.kind,
    key: row.key,
    entryRef: row.entryRef,
    versionSpec: row.versionSpec,
    resolvedVersion: row.resolvedVersion,
    optionsJson: row.options === undefined ? null : row.options,
    schemaVersion: CURRENT_SETUP_SCHEMA_VERSION,
    conversationId: row.conversationId,
    state: row.state,
    archivedAt: row.archivedAt,
    updatedAt: row.updatedAt,
  };
};

export class DrizzleSetupRepo implements SetupRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  async insert(
    setup: SetupEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(setups)
      .values({
        ...toValues(setup),
        id: setup.id,
        projectId: setup.projectId,
        createdByUserId: setup.createdByUserId,
        createdAt: setup.createdAt,
      })
      .returning();
    if (!row) {
      throw new PersistenceError(`Setup ${setup.id} was not inserted`);
    }
    return setupFromRow(row);
  }

  async update(
    setup: SetupEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .update(setups)
      .set(toValues(setup))
      .where(eq(setups.id, setup.id))
      .returning();
    if (!row) {
      throw new PersistenceError(`Setup ${setup.id} was not updated`);
    }
    return setupFromRow(row);
  }

  async findById(
    projectId: UuidV7,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(setups)
      .where(and(eq(setups.projectId, projectId), eq(setups.id, id)))
      .limit(1);
    return row ? setupFromRow(row) : null;
  }

  async findLiveByKey(
    projectId: UuidV7,
    key: string,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(setups)
      .where(
        and(
          eq(setups.projectId, projectId),
          eq(setups.key, key),
          isNull(setups.archivedAt),
        ),
      )
      .limit(1);
    return row ? setupFromRow(row) : null;
  }

  async findLiveByConversationId(
    projectId: UuidV7,
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(setups)
      .where(
        and(
          eq(setups.projectId, projectId),
          eq(setups.conversationId, conversationId),
          isNull(setups.archivedAt),
        ),
      )
      .orderBy(asc(setups.createdAt))
      .limit(1);
    return row ? setupFromRow(row) : null;
  }

  async listLive(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(setups)
      .where(and(eq(setups.projectId, projectId), isNull(setups.archivedAt)))
      .orderBy(asc(setups.key));
    return readRowsSkippingUnreadable(rows, readSetupRow, this.logger, (row) => ({
      table: "setups",
      setupId: row.id,
    }));
  }

  async listByIds(
    projectId: UuidV7,
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity[]> {
    if (ids.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(setups)
      .where(
        and(eq(setups.projectId, projectId), inArray(setups.id, [...ids])),
      );
    return readRowsSkippingUnreadable(rows, readSetupRow, this.logger, (row) => ({
      table: "setups",
      setupId: row.id,
    }));
  }

  async addKeys(
    setup: SetupEntity,
    keys: readonly SetupKeyRef[],
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    const db = dbExecutor ?? getDb();
    await db
      .insert(setupKeys)
      .values(
        keys.map((ref) => ({
          setupId: setup.id,
          projectId: setup.projectId,
          definitionKind: ref.definitionKind,
          key: ref.key,
          ownedSince: now,
        })),
      )
      .onConflictDoUpdate({
        target: [setupKeys.setupId, setupKeys.definitionKind, setupKeys.key],
        set: { ownedSince: now, ownedUntil: null },
        setWhere: isNotNull(setupKeys.ownedUntil),
      });
  }

  async listKeys(
    setupId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupKey[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(setupKeys)
      .where(eq(setupKeys.setupId, setupId))
      .orderBy(
        asc(setupKeys.ownedSince),
        asc(setupKeys.definitionKind),
        asc(setupKeys.key),
      );
    return rows.map(setupKeyFromRow);
  }

  async findLiveOwnersOfKeys(
    projectId: UuidV7,
    keys: readonly SetupKeyRef[],
    dbExecutor?: DbExecutor,
  ): Promise<SetupKeyOwner[]> {
    if (keys.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({ key: setupKeys, setup: setups })
      .from(setupKeys)
      .innerJoin(setups, eq(setups.id, setupKeys.setupId))
      .where(
        and(
          eq(setupKeys.projectId, projectId),
          isNull(setupKeys.ownedUntil),
          isNull(setups.archivedAt),
          or(
            ...keys.map((ref) =>
              and(
                eq(setupKeys.definitionKind, ref.definitionKind),
                eq(setupKeys.key, ref.key),
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(setupKeys.definitionKind), asc(setupKeys.key));
    return readRowsSkippingUnreadable(
      rows,
      (row) => {
        const read = readSetupRow(row.setup);
        return read.success
          ? {
              success: true as const,
              value: {
                definitionKind: row.key.definitionKind,
                key: row.key.key,
                setup: read.value,
              },
            }
          : read;
      },
      this.logger,
      (row) => ({ table: "setups", setupId: row.setup.id }),
    );
  }

  async markKeyTakenOver(
    setupId: UuidV7,
    ref: SetupKeyRef,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .update(setupKeys)
      .set({ ownedUntil: now })
      .where(
        and(
          eq(setupKeys.setupId, setupId),
          eq(setupKeys.definitionKind, ref.definitionKind),
          eq(setupKeys.key, ref.key),
          isNull(setupKeys.ownedUntil),
        ),
      );
  }
}
