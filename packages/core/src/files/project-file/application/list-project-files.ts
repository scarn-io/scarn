import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  listProjectFilesInputSchema,
  type ListProjectFilesInput,
  type ProjectFolderPageContract,
} from "../contracts/project-file-contracts";
import { projectFolderEntryToContract } from "./project-file-contract-mapper";
import type { FilesActor } from "../domain/files-actor";
import { PROJECT_FILE_LIMITS } from "../contracts/project-file-limits";
import { parseProjectFolderPath } from "../contracts/project-file-path";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";

export type ListProjectFilesDeps = FilesAccessDeps & {
  projectFileRepo: Pick<ProjectFileRepo, "listFolder">;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * One page of a folder: its subfolders first, then its files, sorted by
 * name or by last modified. `q` keeps entries whose name contains it,
 * ignoring case; `kind` keeps files of that kind and drops folders.
 */
export const listProjectFiles = async (
  actor: FilesActor,
  input: ListProjectFilesInput,
  deps: ListProjectFilesDeps,
): Promise<ProjectFolderPageContract> => {
  const parsed = listProjectFilesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const folder = parseProjectFolderPath(parsed.folder);
  await requireFilesAccess(
    actor,
    projectId,
    folder,
    "read",
    deps,
    deps.dbExecutor,
  );
  const page = await deps.projectFileRepo.listFolder(
    projectId,
    folder,
    {
      after: parsed.after && {
        ...parsed.after,
        updatedAt: new Date(parsed.after.updatedAt),
      },
      limit: parsed.limit ?? PROJECT_FILE_LIMITS.listPageSize,
      sort: parsed.sort,
      q: parsed.q === "" ? undefined : parsed.q,
      kind: parsed.kind,
    },
    deps.dbExecutor,
  );
  return {
    folder,
    items: page.items.map(projectFolderEntryToContract),
    nextAfter: page.nextAfter && {
      ...page.nextAfter,
      updatedAt: page.nextAfter.updatedAt.toISOString(),
    },
  };
};
