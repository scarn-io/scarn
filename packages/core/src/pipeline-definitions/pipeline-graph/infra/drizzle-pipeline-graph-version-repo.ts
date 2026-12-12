import { and, desc, eq, inArray, is, max } from "drizzle-orm";
import { versionProvenanceFromRow } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { PgAsyncTransaction } from "drizzle-orm/pg-core";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  pipelineGraphVersionSteps,
  pipelineGraphVersions,
} from "@scarn/core/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { LruCache } from "@scarn/core/lib/lru-cache";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type { PipelineGraphVersionRepo } from "../application/pipeline-graph-version-repo";
import { readStoredPipelineDocument } from "../contracts/pipeline-graph-version-stored";
import {
  PipelineGraphVersionEntity,
  type PinnedStep,
} from "../domain/pipeline-graph-version-entity";

type VersionRow = typeof pipelineGraphVersions.$inferSelect;
type StepRow = typeof pipelineGraphVersionSteps.$inferSelect;

const readVersionRow = (
  row: VersionRow,
  steps: readonly PinnedStep[],
): StoredReadResult<PipelineGraphVersionEntity> => {
  const read = readStoredPipelineDocument(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  return {
    success: true,
    value: PipelineGraphVersionEntity.rehydrate({
      id: row.id as UuidV7,
      pipelineGraphId: row.pipelineGraphId as UuidV7,
      version: row.version,
      definitionJson: read.value,
      schemaVersion: row.schemaVersion,
      contentHash: row.contentHash,
      steps,
      status: row.status,
      builderSessionId: row.builderSessionId as UuidV7 | null,
      savedByTaskRunId: row.savedByTaskRunId as UuidV7 | null,
      baseVersion: row.baseVersion,
      ...versionProvenanceFromRow(row),
      createdAt: row.createdAt,
    }),
  };
};

const pinnedStepsOf = (
  row: VersionRow,
  stepRows: readonly StepRow[],
): PinnedStep[] =>
  stepRows
    .filter((step) => step.pipelineGraphVersionId === row.id)
    .map((step) => ({
      stepKey: step.stepKey,
      stepDefinitionId: step.stepDefinitionId as UuidV7,
    }));

const loadStepRows = async (
  rows: readonly VersionRow[],
  db: DbExecutor,
): Promise<StepRow[]> =>
  rows.length === 0
    ? []
    : await db
        .select()
        .from(pipelineGraphVersionSteps)
        .where(
          inArray(
            pipelineGraphVersionSteps.pipelineGraphVersionId,
            rows.map((row) => row.id),
          ),
        );

/** A row that does not parse is a persistence fault: this code wrote it. */
export const pipelineGraphVersionFromRow = (
  row: VersionRow,
  steps: readonly PinnedStep[] = [],
): PipelineGraphVersionEntity => {
  const read = readVersionRow(row, steps);
  if (!read.success) {
    throw new PersistenceError(
      `pipeline graph version ${row.id} is unreadable: ${read.reason}`,
      "PIPELINE_GRAPH_VERSION_ROW_UNREADABLE",
    );
  }
  return read.value;
};

/**
 * Loads the pinned steps for `rows` and maps them to entities, in row order.
 * An unreadable version is logged and left out, so one bad row doesn't stop
 * the others from loading.
 */
export const loadPipelineGraphVersions = async (
  rows: readonly VersionRow[],
  db: DbExecutor,
  logger: Logger,
): Promise<PipelineGraphVersionEntity[]> => {
  const stepRows = await loadStepRows(rows, db);
  return readRowsSkippingUnreadable(
    rows,
    (row) => readVersionRow(row, pinnedStepsOf(row, stepRows)),
    logger,
    (row) => ({
      table: "pipeline_graph_versions",
      pipelineGraphId: row.pipelineGraphId,
      pipelineGraphVersionId: row.id,
    }),
  );
};

/** Maps the one row of a single-version read; an unreadable row throws. */
const loadOne = async (
  rows: readonly VersionRow[],
  db: DbExecutor,
): Promise<PipelineGraphVersionEntity | null> => {
  const [row] = rows;
  if (!row) {
    return null;
  }
  const stepRows = await loadStepRows([row], db);
  return pipelineGraphVersionFromRow(row, pinnedStepsOf(row, stepRows));
};

const VERSION_CACHE_CAPACITY = 500;

/**
 * `load` and `loadMany` keep the active versions they read in an in-process
 * LRU: an active version row and its pinned steps never change once
 * inserted (a draft becomes active when its session is saved), and runs keep
 * the version they're pinned to from being deleted. Misses aren't cached.
 *
 * A transaction sees only committed versions plus the ones it inserted
 * itself, so reads inside a transaction are cached too, except for versions
 * this repo inserted inside a transaction: those may still roll back. Such a
 * version is cached once a read outside any transaction finds it.
 */
export class DrizzlePipelineGraphVersionRepo implements PipelineGraphVersionRepo {
  private readonly versionCache = new LruCache<
    UuidV7,
    PipelineGraphVersionEntity
  >(VERSION_CACHE_CAPACITY);

  private readonly insertedInTransaction = new LruCache<UuidV7, true>(
    VERSION_CACHE_CAPACITY,
  );

  constructor(private readonly logger: Logger = noopLogger) {}

  async load(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity | null> {
    const cached = this.versionCache.get(id);
    if (cached) {
      return cached;
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineGraphVersions)
      .where(eq(pipelineGraphVersions.id, id))
      .limit(1);
    const version = await loadOne(rows, db);
    if (version) {
      this.remember(version, db);
    }
    return version;
  }

  async loadMany(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity[]> {
    const cached = new Map<UuidV7, PipelineGraphVersionEntity>();
    const missing: UuidV7[] = [];
    for (const id of new Set(ids)) {
      const version = this.versionCache.get(id);
      if (version) {
        cached.set(id, version);
      } else {
        missing.push(id);
      }
    }
    if (missing.length === 0) {
      return [...cached.values()];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineGraphVersions)
      .where(inArray(pipelineGraphVersions.id, missing));
    const loaded = await loadPipelineGraphVersions(rows, db, this.logger);
    for (const version of loaded) {
      this.remember(version, db);
    }
    return [...cached.values(), ...loaded];
  }

  /** A builder draft isn't cached: saving its session makes it active. */
  private remember(version: PipelineGraphVersionEntity, db: DbExecutor): void {
    if (
      version.status === "draft" ||
      (is(db, PgAsyncTransaction) && this.insertedInTransaction.get(version.id))
    ) {
      return;
    }
    this.versionCache.set(version.id, version);
  }

  async loadByNumber(
    pipelineGraphId: UuidV7,
    version: number,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity | null> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineGraphVersions)
      .where(
        and(
          eq(pipelineGraphVersions.pipelineGraphId, pipelineGraphId),
          eq(pipelineGraphVersions.version, version),
        ),
      )
      .limit(1);
    return await loadOne(rows, db);
  }

  async loadLatestActiveByGraphId(
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity | null> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineGraphVersions)
      .where(
        and(
          eq(pipelineGraphVersions.pipelineGraphId, pipelineGraphId),
          eq(pipelineGraphVersions.status, "active"),
        ),
      )
      .orderBy(desc(pipelineGraphVersions.version))
      .limit(1);
    return await loadOne(rows, db);
  }

  async loadLatestVersionNumber(
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ version: max(pipelineGraphVersions.version) })
      .from(pipelineGraphVersions)
      .where(eq(pipelineGraphVersions.pipelineGraphId, pipelineGraphId));
    return row?.version ?? 0;
  }

  async listByGraphId(
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineGraphVersions)
      .where(eq(pipelineGraphVersions.pipelineGraphId, pipelineGraphId))
      .orderBy(desc(pipelineGraphVersions.version));
    return await loadPipelineGraphVersions(rows, db, this.logger);
  }

  async insert(
    version: PipelineGraphVersionEntity,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineGraphVersionEntity> {
    const db = dbExecutor ?? getDb();
    if (is(db, PgAsyncTransaction)) {
      this.insertedInTransaction.set(version.id, true);
    }
    await db.insert(pipelineGraphVersions).values({
      id: version.id,
      pipelineGraphId: version.pipelineGraphId,
      version: version.version,
      definitionJson: version.definitionJson,
      schemaVersion: version.schemaVersion,
      contentHash: version.contentHash,
      status: version.status,
      builderSessionId: version.builderSessionId,
      savedByTaskRunId: version.savedByTaskRunId,
      baseVersion: version.baseVersion,
      origin: version.origin,
      createdByUserId: version.createdByUserId,
      gitCommit: version.gitCommit,
      gitBranch: version.gitBranch,
      createdAt: version.createdAt ?? new Date(),
    });
    if (version.steps.length > 0) {
      await db.insert(pipelineGraphVersionSteps).values(
        version.steps.map((step) => ({
          pipelineGraphVersionId: version.id,
          stepKey: step.stepKey,
          stepDefinitionId: step.stepDefinitionId,
        })),
      );
    }
    const inserted = await this.load(version.id, db);
    if (!inserted) {
      throw new PersistenceError(
        `Failed to insert pipeline graph version ${version.id}`,
        "PIPELINE_GRAPH_VERSION_INSERT_FAILED",
      );
    }
    return inserted;
  }
}
