import { and, eq, gt, inArray, type SQL } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError, PersistenceError } from "@scarn/core/lib/errors";
import { projectIntegrations, slackChannels } from "@scarn/core/lib/db/schema";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type {
  ProjectIntegrationRepo,
  SlackChannelMapping,
} from "../application/project-integration-repo";
import {
  CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION,
  readStoredProjectIntegrationScope,
} from "../contracts/project-integration-scope-stored";
import { readStoredSlackIntegrationSettings } from "../contracts/slack-integration-settings-stored";
import { SlackChannelAlreadyMappedError } from "../domain/slack-channel-already-mapped-error";
import {
  PROJECT_INTEGRATION_STATUSES,
  ProjectIntegrationEntity,
  isGitHubAppIntegration,
  isSlackIntegration,
  type GitHubAppProjectIntegration,
  type SlackProjectIntegration,
  type ProjectIntegrationStatus,
} from "../domain/project-integration-entity";

const parseStatus = (value: string): ProjectIntegrationStatus =>
  (PROJECT_INTEGRATION_STATUSES as readonly string[]).includes(value)
    ? (value as ProjectIntegrationStatus)
    : "active";

/** Raised when a channel is already mapped to another Slack integration. */
export const slackChannelAlreadyMappedError = () =>
  new SlackChannelAlreadyMappedError();

const toRow = (integration: ProjectIntegrationEntity) => {
  const row = integration.toJSON();
  return {
    id: row.id,
    projectId: row.projectId,
    kind: integration.kind,
    installationId: row.installationId,
    slackInstallationId: row.slackInstallationId ?? null,
    externalScopeJson: row.externalScopeJson,
    settingsJson: row.settingsJson ?? null,
    schemaVersion: CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION,
    status: row.status,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError,
    firstSyncHorizonDays: row.firstSyncHorizonDays,
    createdAt: row.createdAt ?? new Date(),
    updatedAt: row.updatedAt ?? new Date(),
  };
};

/**
 * Page size for `listActive()` internal keyset pagination. Overridable via
 * the (test-only) `pageSize` option so tests can exercise multi-page
 * traversal without seeding hundreds of rows.
 */
export const LIST_ACTIVE_DEFAULT_PAGE_SIZE = 500;

type ProjectIntegrationRow = typeof projectIntegrations.$inferSelect;

/**
 * Reads a row through the stored scope reader. A row whose scope, kind,
 * installation id or other columns don't fit is unreadable.
 */
export const readProjectIntegrationRow = (
  row: ProjectIntegrationRow,
): StoredReadResult<ProjectIntegrationEntity> => {
  const scope = readStoredProjectIntegrationScope(row.schemaVersion, row);
  if (!scope.success) {
    return scope;
  }
  let settings = null;
  if (row.settingsJson !== null) {
    const readSettings = readStoredSlackIntegrationSettings(
      row.schemaVersion,
      row,
    );
    if (!readSettings.success) {
      return readSettings;
    }
    settings = readSettings.value;
  }
  try {
    return {
      success: true,
      value: ProjectIntegrationEntity.fromStored({
        ...scope.value,
        id: parseUuidV7(row.id),
        projectId: parseUuidV7(row.projectId),
        installationId: row.installationId,
        slackInstallationId: row.slackInstallationId,
        settings,
        status: parseStatus(row.status),
        lastSyncedAt: row.lastSyncedAt,
        lastError: row.lastError,
        firstSyncHorizonDays: row.firstSyncHorizonDays,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }),
    };
  } catch (error: unknown) {
    if (error instanceof CoreError) {
      return { success: false, reason: error.message };
    }
    throw error;
  }
};

/** A row that does not read is a persistence fault: this code wrote it. */
export const projectIntegrationFromRow = (
  row: ProjectIntegrationRow,
): ProjectIntegrationEntity => {
  const read = readProjectIntegrationRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `project integration ${row.id} is unreadable: ${read.reason}`,
      "PROJECT_INTEGRATION_ROW_UNREADABLE",
    );
  }
  return read.value;
};

/**
 * Replaces a Slack integration's `slack_channels` rows with its scope's
 * channels. Other kinds have none.
 */
const replaceSlackChannels = async (
  integration: ProjectIntegrationEntity,
  tx: DbExecutor,
): Promise<void> => {
  if (integration.kind !== "slack") {
    return;
  }
  await tx
    .delete(slackChannels)
    .where(eq(slackChannels.slackIntegrationId, integration.id));
  if (integration.scope.channels.length === 0) {
    return;
  }
  await tx.insert(slackChannels).values(
    integration.scope.channels.map((channel) => ({
      slackIntegrationId: integration.id,
      teamId: integration.scope.teamId,
      channelId: channel.channelId,
    })),
  );
};

/** The log fields that identify a skipped row. */
const describeRow = (row: ProjectIntegrationRow) => ({
  table: "project_integrations",
  projectIntegrationId: row.id,
  projectId: row.projectId,
  kind: row.kind,
});

/**
 * Single-row reads throw `PROJECT_INTEGRATION_ROW_UNREADABLE` on a row that
 * doesn't read; list reads log it at `error` with the integration id and
 * leave it out, so one bad row doesn't stop the sync tick or the project's
 * integration list.
 */
export class DrizzleProjectIntegrationRepo implements ProjectIntegrationRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private readRows(
    rows: readonly ProjectIntegrationRow[],
  ): ProjectIntegrationEntity[] {
    return readRowsSkippingUnreadable(
      rows,
      readProjectIntegrationRow,
      this.logger,
      describeRow,
    );
  }

  async create(
    integration: ProjectIntegrationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity> {
    const db = dbExecutor ?? getDb();
    return this.withChannelConflicts(() =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .insert(projectIntegrations)
          .values(toRow(integration))
          .returning();
        if (!row) {
          throw new Error("Failed to create project integration");
        }
        await replaceSlackChannels(integration, tx);
        return projectIntegrationFromRow(row);
      }),
    );
  }

  private async withChannelConflicts<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error as Error)) {
        throw slackChannelAlreadyMappedError();
      }
      throw error;
    }
  }

  async save(
    integration: ProjectIntegrationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity> {
    const db = dbExecutor ?? getDb();
    const row = toRow(integration);
    return this.withChannelConflicts(() =>
      db.transaction(async (tx) => {
        const [updated] = await tx
          .update(projectIntegrations)
          .set({
            externalScopeJson: row.externalScopeJson,
            settingsJson: row.settingsJson,
            schemaVersion: row.schemaVersion,
            status: row.status,
            lastSyncedAt: row.lastSyncedAt,
            lastError: row.lastError,
            firstSyncHorizonDays: row.firstSyncHorizonDays,
            updatedAt: new Date(),
          })
          .where(eq(projectIntegrations.id, integration.id))
          .returning();
        if (!updated) {
          throw new Error("Failed to update project integration");
        }
        await replaceSlackChannels(integration, tx);
        return projectIntegrationFromRow(updated);
      }),
    );
  }

  async findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.id, id))
      .limit(1);
    return row ? projectIntegrationFromRow(row) : null;
  }

  async listByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.projectId, projectId))
      .orderBy(projectIntegrations.createdAt);
    return this.readRows(rows);
  }

  async findByInstallationId(
    installationId: string,
    dbExecutor?: DbExecutor,
  ): Promise<GitHubAppProjectIntegration[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(projectIntegrations)
      .where(
        and(
          eq(projectIntegrations.kind, "github_app"),
          eq(projectIntegrations.installationId, installationId),
        ),
      )
      .orderBy(projectIntegrations.createdAt);
    return rows
      .map((row) => projectIntegrationFromRow(row))
      .filter(isGitHubAppIntegration);
  }

  async listSlackByInstallation(
    slackInstallationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackProjectIntegration[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.slackInstallationId, slackInstallationId))
      .orderBy(projectIntegrations.createdAt);
    return this.readRows(rows).filter(isSlackIntegration);
  }

  async findSlackByChannel(
    teamId: string,
    channelId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackProjectIntegration | null> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({ integration: projectIntegrations })
      .from(slackChannels)
      .innerJoin(
        projectIntegrations,
        eq(projectIntegrations.id, slackChannels.slackIntegrationId),
      )
      .where(
        and(
          eq(slackChannels.teamId, teamId),
          eq(slackChannels.channelId, channelId),
        ),
      )
      .limit(1);
    return (
      this.readRows(rows.map((row) => row.integration)).find(
        isSlackIntegration,
      ) ?? null
    );
  }

  async listSlackChannelMappings(
    teamId: string,
    channelIds: readonly string[],
    dbExecutor?: DbExecutor,
  ): Promise<SlackChannelMapping[]> {
    if (channelIds.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        channelId: slackChannels.channelId,
        integrationId: projectIntegrations.id,
        projectId: projectIntegrations.projectId,
      })
      .from(slackChannels)
      .innerJoin(
        projectIntegrations,
        eq(projectIntegrations.id, slackChannels.slackIntegrationId),
      )
      .where(
        and(
          eq(slackChannels.teamId, teamId),
          inArray(slackChannels.channelId, [...channelIds]),
        ),
      );
    return rows.map((row) => ({
      channelId: row.channelId,
      integrationId: parseUuidV7(row.integrationId),
      projectId: parseUuidV7(row.projectId),
    }));
  }

  /**
   * Returns every active-or-error-status integration, paging through the
   * table internally via keyset (cursor) pagination on `id` (a UUIDv7, so
   * ordering by it also orders by creation time) rather than issuing a
   * single unbounded `select`. Callers see one flat array; the paging is an
   * implementation detail.
   */
  async listActive(
    dbExecutor?: DbExecutor,
    options?: { pageSize?: number },
  ): Promise<ProjectIntegrationEntity[]> {
    return this.listPaged(
      inArray(projectIntegrations.status, ["active", "error"]),
      dbExecutor,
      options,
    );
  }

  private async listPaged(
    filter: SQL | undefined,
    dbExecutor?: DbExecutor,
    options?: { pageSize?: number },
  ): Promise<ProjectIntegrationEntity[]> {
    const db = dbExecutor ?? getDb();
    const pageSize = options?.pageSize ?? LIST_ACTIVE_DEFAULT_PAGE_SIZE;

    const results: ProjectIntegrationEntity[] = [];
    let cursor: string | null = null;
    for (;;) {
      const rows = await db
        .select()
        .from(projectIntegrations)
        .where(
          cursor ? and(filter, gt(projectIntegrations.id, cursor)) : filter,
        )
        .orderBy(projectIntegrations.id)
        .limit(pageSize);

      results.push(...this.readRows(rows));

      if (rows.length < pageSize) break;
      cursor = rows[rows.length - 1]?.id ?? null;
      if (!cursor) break;
    }

    return results;
  }

  async delete(
    id: UuidV7,
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .delete(projectIntegrations)
      .where(
        and(
          eq(projectIntegrations.id, id),
          eq(projectIntegrations.projectId, projectId),
        ),
      )
      .returning({ id: projectIntegrations.id });
    return rows.length;
  }

  async deleteByInstallationId(
    installationId: string,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .delete(projectIntegrations)
      .where(
        and(
          eq(projectIntegrations.kind, "github_app"),
          eq(projectIntegrations.installationId, installationId),
        ),
      )
      .returning({ id: projectIntegrations.id });
    return rows.length;
  }
}
