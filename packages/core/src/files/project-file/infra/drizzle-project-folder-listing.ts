import { sql, type SQL } from "drizzle-orm";
import {
  parseNullableUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { projectFiles } from "@scarn/core/lib/db/schema";
import type { ArtifactKind } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type {
  ProjectFileListCursor,
  ProjectFileListSort,
  ProjectFolderEntry,
  ProjectFolderPage,
} from "../application/project-file-repo";
import { ProjectFileEntity } from "../domain/project-file";
import type {
  ProjectFilePath,
  ProjectFolderPath,
} from "../contracts/project-file-path";

/**
 * One folder of a project's Files area in a single query: every file under
 * the folder grouped by the next path segment, so a group is either a direct
 * file or a subfolder with its newest `updated_at`, file count and size.
 */

type FolderListingRow = {
  entry_type: "folder" | "file";
  name: string;
  updated_at: Date | string;
  file_count: number | string;
  size_bytes: number | string;
  id: string | null;
  project_id: string | null;
  path: string | null;
  revision: number | null;
  object_key: string | null;
  content_type: string | null;
  kind: string | null;
  created_at: Date | string | null;
  file_updated_at: Date | string | null;
  updated_by_user_id: string | null;
  updated_by_task_run_id: string | null;
};

export const escapeLikePattern = (value: string): string =>
  value.replace(/[\\%_]/g, (match) => `\\${match}`);

const folderPrefix = (folder: string): string =>
  folder === "/" ? "/" : `${folder}/`;

const toDate = (value: Date | string): Date =>
  value instanceof Date ? value : new Date(value);

const listingRowToEntry = (
  row: FolderListingRow,
  folder: ProjectFolderPath,
): ProjectFolderEntry => {
  if (row.entry_type === "folder") {
    return {
      type: "folder",
      name: row.name,
      path: `${folderPrefix(folder)}${row.name}` as ProjectFolderPath,
      updatedAt: toDate(row.updated_at),
      fileCount: Number(row.file_count),
      sizeBytes: Number(row.size_bytes),
    };
  }
  return {
    type: "file",
    name: row.name,
    file: ProjectFileEntity.rehydrate({
      id: parseUuidV7(row.id ?? ""),
      projectId: parseUuidV7(row.project_id ?? ""),
      path: (row.path ?? "") as ProjectFilePath,
      revision: row.revision ?? 0,
      objectKey: row.object_key ?? "",
      sizeBytes: Number(row.size_bytes),
      contentType: row.content_type ?? "",
      kind: (row.kind ?? "generic") as ArtifactKind,
      updatedByUserId: parseNullableUuidV7(row.updated_by_user_id),
      updatedByTaskRunId: parseNullableUuidV7(row.updated_by_task_run_id),
      createdAt: toDate(row.created_at ?? row.updated_at),
      updatedAt: toDate(row.file_updated_at ?? row.updated_at),
    }),
  };
};

const cursorCondition = (
  after: ProjectFileListCursor | undefined,
  sort: ProjectFileListSort,
): SQL => {
  if (after === undefined) {
    return sql`true`;
  }
  const rank = after.type === "folder" ? 0 : 1;
  const afterName = sql`${after.name}::text collate "C"`;
  const name = sql`g.name collate "C"`;
  if (sort === "name") {
    return sql`(g.rank > ${rank} or (g.rank = ${rank} and ${name} > ${afterName}))`;
  }
  const afterUpdatedAt = sql`${after.updatedAt.toISOString()}::timestamptz`;
  return sql`(g.rank > ${rank} or (g.rank = ${rank} and (g.updated_at < ${afterUpdatedAt} or (g.updated_at = ${afterUpdatedAt} and ${name} > ${afterName}))))`;
};

const nameFilter = (q: string | undefined): SQL =>
  q === undefined || q === ""
    ? sql`true`
    : sql`strpos(lower(g.name), lower(${q})) > 0`;

const kindFilter = (kind: ArtifactKind | undefined): SQL =>
  kind === undefined ? sql`true` : sql`(g.rank = 1 and f.kind = ${kind})`;

const lastCursor = (entry: ProjectFolderEntry): ProjectFileListCursor => ({
  type: entry.type,
  name: entry.name,
  updatedAt: entry.type === "folder" ? entry.updatedAt : entry.file.updatedAt,
});

export const listProjectFolder = async (
  db: DbExecutor,
  projectId: UuidV7,
  folder: ProjectFolderPath,
  options: {
    after?: ProjectFileListCursor | undefined;
    limit: number;
    sort: ProjectFileListSort;
    q?: string | undefined;
    kind?: ArtifactKind | undefined;
  },
): Promise<ProjectFolderPage> => {
  const { after, limit, sort, q, kind } = options;
  const prefix = folderPrefix(folder);
  const order =
    sort === "name"
      ? sql`g.rank, g.name collate "C"`
      : sql`g.rank, g.updated_at desc, g.name collate "C"`;
  const result = await db.execute<FolderListingRow>(sql`
    with under as (
      select
        ${projectFiles.id} as id,
        ${projectFiles.updatedAt} as updated_at,
        ${projectFiles.sizeBytes} as size_bytes,
        substr(${projectFiles.path}, ${prefix.length + 1}) as rest
      from ${projectFiles}
      where ${projectFiles.projectId} = ${projectId}
        and ${projectFiles.path} like ${`${escapeLikePattern(prefix)}%`}
    ),
    g as (
      select
        case when strpos(rest, '/') = 0 then 1 else 0 end as rank,
        split_part(rest, '/', 1) as name,
        date_trunc('milliseconds', max(updated_at)) as updated_at,
        count(*)::int as file_count,
        sum(size_bytes)::bigint as size_bytes,
        (array_agg(id))[1] as file_id
      from under
      group by 1, 2
    )
    select
      case when g.rank = 0 then 'folder' else 'file' end as entry_type,
      g.name,
      g.updated_at,
      g.file_count,
      g.size_bytes,
      f.id,
      f.project_id,
      f.path,
      f.revision,
      f.object_key,
      f.content_type,
      f.kind,
      f.created_at,
      f.updated_at as file_updated_at,
      f.updated_by_user_id,
      f.updated_by_task_run_id
    from g
    left join ${projectFiles} f on g.rank = 1 and f.id = g.file_id
    where ${cursorCondition(after, sort)}
      and ${nameFilter(q)}
      and ${kindFilter(kind)}
    order by ${order}
    limit ${limit + 1}
  `);
  const items = result.rows
    .slice(0, limit)
    .map((row) => listingRowToEntry(row, folder));
  const last = items.at(-1);
  return {
    items,
    nextAfter: result.rows.length > limit && last ? lastCursor(last) : null,
  };
};
