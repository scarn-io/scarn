import { and, asc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectConnectors } from "@scarn/core/lib/db/schema";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type {
  ProjectConnectorReplaceResult,
  ProjectConnectorRepo,
} from "../application/project-connector-repo";
import {
  CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
  readStoredProjectConnectorDefinition,
} from "../contracts/project-connector-definition-stored";
import { ProjectConnectorEntity } from "../domain/project-connector-entity";

type ProjectConnectorRow = typeof projectConnectors.$inferSelect;

/** Reads a row's definition through its version's stored schema. */
export const readProjectConnectorRow = (
  row: ProjectConnectorRow,
): StoredReadResult<ProjectConnectorEntity> => {
  const read = readStoredProjectConnectorDefinition(row.schemaVersion, row);
  if (!read.success) return read;
  return {
    success: true,
    value: ProjectConnectorEntity.rehydrate({
      id: parseUuidV7(row.id),
      projectId: parseUuidV7(row.projectId),
      connectorId: row.connectorId,
      definition: read.value,
      contentHash: row.contentHash,
      pushedAt: row.pushedAt,
      pushedByUserId: parseUuidV7(row.pushedByUserId),
      orphanedAt: row.orphanedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }),
  };
};

/** The connector in `row`; an unreadable row is a persistence fault. */
export const projectConnectorFromRow = (
  row: ProjectConnectorRow,
): ProjectConnectorEntity => {
  const read = readProjectConnectorRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `project connector ${row.id} is unreadable: ${read.reason}`,
      "PROJECT_CONNECTOR_ROW_UNREADABLE",
    );
  }
  return read.value;
};

const toRow = (
  connector: ProjectConnectorEntity,
): typeof projectConnectors.$inferInsert => ({
  id: connector.id,
  projectId: connector.projectId,
  connectorId: connector.connectorId,
  definition: connector.definition,
  schemaVersion: CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
  contentHash: connector.contentHash,
  pushedAt: connector.pushedAt,
  pushedByUserId: connector.pushedByUserId,
  orphanedAt: connector.orphanedAt,
  createdAt: connector.createdAt,
  updatedAt: connector.updatedAt,
});

export class DrizzleProjectConnectorRepo implements ProjectConnectorRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  async listByProject(
    projectId: UuidV7,
    options: { lockForPush?: boolean } = {},
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    if (options.lockForPush === true) {
      await db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`project-connectors:${projectId}`}, 0))`,
      );
    }
    const rows = await db
      .select()
      .from(projectConnectors)
      .where(eq(projectConnectors.projectId, projectId))
      .orderBy(asc(projectConnectors.connectorId));
    return readRowsSkippingUnreadable(
      rows,
      readProjectConnectorRow,
      this.logger,
      (row) => ({
        table: "project_connectors",
        id: row.id,
        projectId: row.projectId,
      }),
    );
  }

  async findById(id: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectConnectors)
      .where(eq(projectConnectors.id, id))
      .limit(1);
    return row ? projectConnectorFromRow(row) : null;
  }

  async findByConnectorId(
    projectId: UuidV7,
    connectorId: string,
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectConnectors)
      .where(
        and(
          eq(projectConnectors.projectId, projectId),
          eq(projectConnectors.connectorId, connectorId),
        ),
      )
      .limit(1);
    return row ? projectConnectorFromRow(row) : null;
  }

  async replaceForPush(
    input: {
      projectId: UuidV7;
      pushed: readonly ProjectConnectorEntity[];
      now: Date;
    },
    dbExecutor: DbExecutor,
  ): Promise<ProjectConnectorReplaceResult> {
    for (const connector of input.pushed) {
      const row = toRow(connector);
      await dbExecutor
        .insert(projectConnectors)
        .values(row)
        .onConflictDoUpdate({
          target: [projectConnectors.projectId, projectConnectors.connectorId],
          set: {
            definition: row.definition,
            schemaVersion: row.schemaVersion,
            contentHash: row.contentHash,
            pushedAt: row.pushedAt,
            pushedByUserId: row.pushedByUserId,
            orphanedAt: null,
            updatedAt: row.updatedAt,
          },
        });
    }
    const pushedIds = input.pushed.map((connector) => connector.connectorId);
    const notPushed = and(
      eq(projectConnectors.projectId, input.projectId),
      pushedIds.length > 0
        ? notInArray(projectConnectors.connectorId, pushedIds)
        : undefined,
    );
    await dbExecutor
      .update(projectConnectors)
      .set({ orphanedAt: input.now, updatedAt: input.now })
      .where(and(notPushed, isNull(projectConnectors.orphanedAt)));
    const orphaned = await dbExecutor
      .select({ connectorId: projectConnectors.connectorId })
      .from(projectConnectors)
      .where(notPushed)
      .orderBy(asc(projectConnectors.connectorId));
    return {
      orphanedConnectorIds: orphaned.map((row) => row.connectorId),
    };
  }
}
