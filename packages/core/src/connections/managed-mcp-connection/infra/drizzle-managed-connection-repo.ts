import { and, asc, eq, gt, inArray, lte, or, type SQL } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  managedMcpConnections,
  managedOAuthGrants,
} from "@scarn/core/lib/db/schema";
import { readRowsSkippingUnreadable } from "@scarn/core/lib/db/stored-json";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import { CoreError } from "@scarn/core/lib/errors";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type { ManagedConnectionRepo } from "../application/managed-connection-repo";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import {
  managedConnectionFromRow,
  managedConnectionToRow,
  readManagedConnectionRow,
  type ManagedConnectionRow,
} from "./managed-connection-row-mapper";

export { managedConnectionFromRow };

const connectionExists = () =>
  new CoreError({
    code: "MANAGED_CONNECTION_EXISTS",
    message: "This project already has a connection with this name or MCP URL.",
    status: 409,
  });

export class DrizzleManagedConnectionRepo implements ManagedConnectionRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private toEntity(row: ManagedConnectionRow): ManagedConnectionEntity {
    return managedConnectionFromRow(row, this.logger);
  }

  async findById(
    projectId: UuidV7,
    connectionId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          eq(managedMcpConnections.id, connectionId),
          eq(managedMcpConnections.projectId, projectId),
        ),
      )
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async listByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ManagedConnectionEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(managedMcpConnections)
      .where(eq(managedMcpConnections.projectId, projectId))
      .orderBy(asc(managedMcpConnections.createdAt));
    return readRowsSkippingUnreadable(
      rows,
      (row) => readManagedConnectionRow(row, this.logger),
      this.logger,
      (row) => ({
        table: "managed_mcp_connections",
        projectId: row.projectId,
        connectionId: row.id,
      }),
    );
  }

  async listByProjectConnectorIds(
    projectId: UuidV7,
    projectConnectorIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<ManagedConnectionEntity[]> {
    if (projectConnectorIds.length === 0) {
      return [];
    }
    const rows = await (dbExecutor ?? getDb())
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          eq(managedMcpConnections.projectId, projectId),
          inArray(managedMcpConnections.projectConnectorId, [
            ...projectConnectorIds,
          ]),
        ),
      )
      .orderBy(asc(managedMcpConnections.createdAt));
    return readRowsSkippingUnreadable(
      rows,
      (row) => readManagedConnectionRow(row, this.logger),
      this.logger,
      (row) => ({
        table: "managed_mcp_connections",
        projectId: row.projectId,
        connectionId: row.id,
      }),
    );
  }

  async loadForUpdate(
    projectId: UuidV7,
    connectionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    const [row] = await dbExecutor
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          eq(managedMcpConnections.id, connectionId),
          eq(managedMcpConnections.projectId, projectId),
        ),
      )
      .limit(1)
      .for("update");
    return row ? this.toEntity(row) : null;
  }

  async loadForShare(
    projectId: UuidV7,
    connectionId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    const [row] = await dbExecutor
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          eq(managedMcpConnections.id, connectionId),
          eq(managedMcpConnections.projectId, projectId),
        ),
      )
      .limit(1)
      .for("share");
    return row ? this.toEntity(row) : null;
  }

  async loadManyForShare(
    projectId: UuidV7,
    connectionIds: readonly UuidV7[],
    dbExecutor: DbExecutor,
  ): Promise<ManagedConnectionEntity[]> {
    if (connectionIds.length === 0) {
      return [];
    }
    const rows = await dbExecutor
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          inArray(managedMcpConnections.id, [...connectionIds]),
          eq(managedMcpConnections.projectId, projectId),
        ),
      )
      .orderBy(asc(managedMcpConnections.id))
      .for("share");
    return rows.map((row) => this.toEntity(row));
  }

  async loadByName(
    projectId: UuidV7,
    name: string,
    dbExecutor?: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    return await this.loadOneWhere(
      projectId,
      eq(managedMcpConnections.name, name),
      dbExecutor ?? getDb(),
    );
  }

  async loadByNameForUpdate(
    projectId: UuidV7,
    name: string,
    dbExecutor: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    const [row] = await dbExecutor
      .select()
      .from(managedMcpConnections)
      .where(
        and(
          eq(managedMcpConnections.projectId, projectId),
          eq(managedMcpConnections.name, name),
        ),
      )
      .limit(1)
      .for("update");
    return row ? this.toEntity(row) : null;
  }

  async loadByResource(
    projectId: UuidV7,
    resource: string,
    dbExecutor?: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    return await this.loadOneWhere(
      projectId,
      and(
        eq(managedMcpConnections.kind, "mcp"),
        eq(managedMcpConnections.resource, resource),
      ),
      dbExecutor ?? getDb(),
    );
  }

  async insert(
    entity: ManagedConnectionEntity,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    try {
      await db
        .insert(managedMcpConnections)
        .values(managedConnectionToRow(entity));
    } catch (error) {
      if (isUniqueViolation(error as Error)) {
        throw connectionExists();
      }
      throw error;
    }
  }

  async saveIfVersion(
    entity: ManagedConnectionEntity,
    expectedVersion: number,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const row = managedConnectionToRow(entity);
    const rows = await this.updateCatchingTaken(
      db,
      row,
      entity,
      expectedVersion,
    );
    return rows.length === 1;
  }

  private async updateCatchingTaken(
    db: DbExecutor,
    row: typeof managedMcpConnections.$inferInsert,
    entity: ManagedConnectionEntity,
    expectedVersion: number,
  ): Promise<{ id: string }[]> {
    try {
      return await this.update(db, row, entity, expectedVersion);
    } catch (error) {
      if (isUniqueViolation(error as Error)) {
        throw connectionExists();
      }
      throw error;
    }
  }

  private async update(
    db: DbExecutor,
    row: typeof managedMcpConnections.$inferInsert,
    entity: ManagedConnectionEntity,
    expectedVersion: number,
  ): Promise<{ id: string }[]> {
    return await db
      .update(managedMcpConnections)
      .set({
        state: row.state,
        reasonCode: row.reasonCode,
        generation: row.generation,
        version: row.version,
        activeGrantId: row.activeGrantId,
        candidateGrantId: row.candidateGrantId,
        connectedByUserId: row.connectedByUserId,
        method: row.method,
        optionChoices: row.optionChoices,
        keyFields: row.keyFields,
        keyHeaders: row.keyHeaders,
        schemaVersion: row.schemaVersion,
        kind: row.kind,
        httpDefinition: row.httpDefinition,
        resource: row.resource,
        issuerOrigin: row.issuerOrigin,
        clientRegistration: row.clientRegistration,
        suppliedClientId: row.suppliedClientId,
        suppliedRedirectUri: row.suppliedRedirectUri,
        scopes: row.scopes,
        updatedAt: row.updatedAt,
      })
      .where(
        and(
          eq(managedMcpConnections.id, entity.id),
          eq(managedMcpConnections.projectId, entity.projectId),
          eq(managedMcpConnections.version, expectedVersion),
        ),
      )
      .returning({ id: managedMcpConnections.id });
  }

  async listLapsed(
    input: { startedBefore: Date; afterId: UuidV7 | null; limit: number },
    dbExecutor?: DbExecutor,
  ): Promise<{ projectId: UuidV7; connectionId: UuidV7 }[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        projectId: managedMcpConnections.projectId,
        connectionId: managedMcpConnections.id,
      })
      .from(managedMcpConnections)
      .leftJoin(
        managedOAuthGrants,
        eq(managedOAuthGrants.id, managedMcpConnections.candidateGrantId),
      )
      .where(
        and(
          input.afterId === null
            ? undefined
            : gt(managedMcpConnections.id, input.afterId),
          or(
            and(
              eq(managedMcpConnections.state, "connecting"),
              lte(managedMcpConnections.updatedAt, input.startedBefore),
            ),
            lte(managedOAuthGrants.createdAt, input.startedBefore),
          ),
        ),
      )
      .orderBy(asc(managedMcpConnections.id))
      .limit(input.limit);
    return rows.map((row) => ({
      projectId: parseUuidV7(row.projectId),
      connectionId: parseUuidV7(row.connectionId),
    }));
  }

  private async loadOneWhere(
    projectId: UuidV7,
    condition: SQL | undefined,
    db: DbExecutor,
  ): Promise<ManagedConnectionEntity | null> {
    const [row] = await db
      .select()
      .from(managedMcpConnections)
      .where(and(eq(managedMcpConnections.projectId, projectId), condition))
      .limit(1);
    return row ? this.toEntity(row) : null;
  }
}
