import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectMemberships, projects } from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import {
  CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION,
  readStoredChatDefaults,
} from "@scarn/core/conversations/chat-config/contracts/chat-config-stored";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ProjectRepo } from "../application/project-repo";
import type { ProjectAccess } from "../domain/project-access";
import {
  ProjectEntity,
  type ProjectEntityProps,
} from "../domain/project-entity";
import { ProjectMembership } from "../domain/project-membership";
import { parseProjectVisibility } from "../contracts/project-visibility";

type ProjectRow = typeof projects.$inferSelect;
type ProjectMembershipRow = typeof projectMemberships.$inferSelect;

const PROJECT_ROW_UNREADABLE = "PROJECT_ROW_UNREADABLE";

const toProjectRow = (project: ProjectEntity) => ({
  id: project.id,
  name: project.name,
  slug: project.slug,
  description: project.description,
  gitUrl: project.gitUrl,
  createdByUserId: project.createdByUserId,
  orgId: project.orgId,
  visibility: project.visibility,
  chatDefaultsJson: project.chatDefaults,
  schemaVersion: CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION,
  createdAt: project.createdAt ?? new Date(),
  updatedAt: project.updatedAt ?? new Date(),
});

const toMembershipRows = (project: ProjectEntity) =>
  project.memberships.map((membership) => ({
    projectId: project.id,
    userId: membership.userId,
    role: membership.role,
    createdAt: membership.createdAt ?? new Date(),
    updatedAt: membership.updatedAt ?? new Date(),
  }));

/**
 * `projects.chat_defaults_json` is read at `schema_version`. Single-row
 * reads throw `PROJECT_ROW_UNREADABLE` on a row that doesn't read; list
 * reads log it and leave the project out.
 */
export class DrizzleProjectRepo implements ProjectRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private readEntity(
    projectRow: ProjectRow,
    membershipRows: ProjectMembershipRow[],
  ): StoredReadResult<ProjectEntity> {
    const chatDefaults = readStoredChatDefaults(
      projectRow.schemaVersion,
      projectRow,
    );
    if (!chatDefaults.success) return chatDefaults;
    return {
      success: true,
      value: ProjectEntity.rehydrate({
        id: projectRow.id as ProjectEntityProps["id"],
        name: projectRow.name,
        slug: projectRow.slug,
        description: projectRow.description,
        gitUrl: projectRow.gitUrl,
        createdByUserId:
          projectRow.createdByUserId as ProjectEntityProps["createdByUserId"],
        orgId: projectRow.orgId as ProjectEntityProps["orgId"],
        memberships: membershipRows.map((membershipRow) => ({
          projectId: membershipRow.projectId as ProjectEntityProps["id"],
          userId: membershipRow.userId as ProjectEntityProps["createdByUserId"],
          role: membershipRow.role,
          createdAt: membershipRow.createdAt,
          updatedAt: membershipRow.updatedAt,
        })),
        visibility: projectRow.visibility,
        chatDefaults: chatDefaults.value,
        createdAt: projectRow.createdAt,
        updatedAt: projectRow.updatedAt,
      }),
    };
  }

  private toEntity(
    projectRow: ProjectRow,
    membershipRows: ProjectMembershipRow[],
  ): ProjectEntity {
    const read = this.readEntity(projectRow, membershipRows);
    if (!read.success) {
      throw new PersistenceError(
        `project ${projectRow.id} is unreadable: ${read.reason}`,
        PROJECT_ROW_UNREADABLE,
      );
    }
    return read.value;
  }

  /** Every readable project of `projectRows`, logging and leaving out the rest. */
  private toEntities(
    projectRows: readonly ProjectRow[],
    membershipRows: readonly ProjectMembershipRow[],
  ): ProjectEntity[] {
    return readRowsSkippingUnreadable(
      projectRows,
      (projectRow) =>
        this.readEntity(
          projectRow,
          membershipRows.filter(
            (membershipRow) => membershipRow.projectId === projectRow.id,
          ),
        ),
      this.logger,
      (projectRow) => ({ table: "projects", projectId: projectRow.id }),
    );
  }

  async load(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity | null> {
    const db = dbExecutor ?? getDb();
    const [projectRow] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1);

    if (!projectRow) {
      return null;
    }

    const membershipRows = await db
      .select()
      .from(projectMemberships)
      .where(eq(projectMemberships.projectId, id));

    return this.toEntity(projectRow, membershipRows);
  }

  async loadAccess(
    id: UuidV7,
    userId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectAccess | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({
        orgId: projects.orgId,
        visibility: projects.visibility,
        membership: {
          role: projectMemberships.role,
          createdAt: projectMemberships.createdAt,
          updatedAt: projectMemberships.updatedAt,
        },
      })
      .from(projects)
      .leftJoin(
        projectMemberships,
        and(
          eq(projectMemberships.projectId, projects.id),
          eq(projectMemberships.userId, userId),
        ),
      )
      .where(eq(projects.id, id))
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      orgId: parseUuidV7(row.orgId),
      visibility: parseProjectVisibility(row.visibility),
      membership: row.membership
        ? ProjectMembership.rehydrate({
            projectId: id,
            userId,
            role: row.membership.role,
            createdAt: row.membership.createdAt,
            updatedAt: row.membership.updatedAt,
          })
        : null,
    };
  }

  async loadForUpdate(
    id: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<ProjectEntity | null> {
    const [projectRow] = await dbExecutor
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1)
      .for("update");

    if (!projectRow) {
      return null;
    }

    const membershipRows = await dbExecutor
      .select()
      .from(projectMemberships)
      .where(eq(projectMemberships.projectId, id));

    return this.toEntity(projectRow, membershipRows);
  }

  async loadByOrgAndSlug(
    orgId: UuidV7,
    slug: string,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity | null> {
    const db = dbExecutor ?? getDb();
    const [projectRow] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, orgId), eq(projects.slug, slug)))
      .limit(1);

    if (!projectRow) {
      return null;
    }

    const membershipRows = await db
      .select()
      .from(projectMemberships)
      .where(eq(projectMemberships.projectId, projectRow.id));

    return this.toEntity(projectRow, membershipRows);
  }

  async listSlugsByOrg(
    orgId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<string[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({ slug: projects.slug })
      .from(projects)
      .where(eq(projects.orgId, orgId));

    return rows.map((row) => row.slug);
  }

  async listByUser(
    userId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        project: projects,
        membership: projectMemberships,
      })
      .from(projectMemberships)
      .innerJoin(projects, eq(projectMemberships.projectId, projects.id))
      .where(eq(projectMemberships.userId, userId));

    const projectIds = [
      ...new Set(rows.map((row) => row.project.id as UuidV7)),
    ];
    const membershipRows = projectIds.length
      ? await db
          .select()
          .from(projectMemberships)
          .where(inArray(projectMemberships.projectId, projectIds))
      : [];

    const projectRows = projectIds.map((projectId) => {
      const projectRow = rows.find(
        (row) => row.project.id === projectId,
      )?.project;

      if (!projectRow) {
        throw new PersistenceError(
          `Failed to load project ${projectId}`,
          "PROJECT_LOAD_FAILED",
        );
      }

      return projectRow;
    });

    return this.toEntities(projectRows, membershipRows);
  }

  async loadMany(
    ids: UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity[]> {
    if (ids.length === 0) return [];
    const db = dbExecutor ?? getDb();

    const projectRows = await db
      .select()
      .from(projects)
      .where(inArray(projects.id, ids));

    if (projectRows.length === 0) return [];

    const membershipRows = await db
      .select()
      .from(projectMemberships)
      .where(
        inArray(
          projectMemberships.projectId,
          projectRows.map((r) => r.id),
        ),
      );

    return this.toEntities(projectRows, membershipRows);
  }

  async create(
    project: ProjectEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity> {
    const createInExecutor = async (tx: DbExecutor) => {
      const [projectRow] = await tx
        .insert(projects)
        .values(toProjectRow(project))
        .returning();

      if (!projectRow) {
        throw new PersistenceError(
          `Failed to create project ${project.id}`,
          "PROJECT_CREATE_FAILED",
        );
      }

      const membershipRows = await tx
        .insert(projectMemberships)
        .values(toMembershipRows(project))
        .returning();

      return this.toEntity(projectRow, membershipRows);
    };

    if (dbExecutor) {
      return await createInExecutor(dbExecutor);
    }

    return await getDb().transaction(async (tx) => await createInExecutor(tx));
  }

  async save(
    project: ProjectEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectEntity> {
    const saveInExecutor = async (tx: DbExecutor) => {
      const [projectRow] = await tx
        .insert(projects)
        .values(toProjectRow(project))
        .onConflictDoUpdate({
          target: projects.id,
          set: {
            name: project.name,
            slug: project.slug,
            description: project.description,
            gitUrl: project.gitUrl,
            createdByUserId: project.createdByUserId,
            orgId: project.orgId,
            visibility: project.visibility,
            chatDefaultsJson: project.chatDefaults,
            schemaVersion: CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION,
            updatedAt: project.updatedAt ?? new Date(),
          },
        })
        .returning();

      if (!projectRow) {
        throw new PersistenceError(
          `Failed to save project ${project.id}`,
          "PROJECT_SAVE_FAILED",
        );
      }

      for (const membershipRow of toMembershipRows(project)) {
        await tx
          .insert(projectMemberships)
          .values(membershipRow)
          .onConflictDoUpdate({
            target: [projectMemberships.projectId, projectMemberships.userId],
            set: {
              role: membershipRow.role,
              updatedAt: membershipRow.updatedAt,
            },
          });
      }

      const membershipRows = await tx
        .select()
        .from(projectMemberships)
        .where(eq(projectMemberships.projectId, project.id));

      return this.toEntity(projectRow, membershipRows);
    };

    if (dbExecutor) {
      return await saveInExecutor(dbExecutor);
    }

    return await getDb().transaction(async (tx) => await saveInExecutor(tx));
  }
}
