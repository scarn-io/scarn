import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  getProjectFilesUsageInputSchema,
  type GetProjectFilesUsageInput,
  type ProjectFilesUsageContract,
} from "../contracts/project-file-contracts";
import type { FilesActor } from "../domain/files-actor";
import { PROJECT_FILE_LIMITS } from "../contracts/project-file-limits";
import { PROJECT_FILES_ROOT } from "../contracts/project-file-path";
import { requireFilesAccess, type FilesAccessDeps } from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";

export type GetProjectFilesUsageDeps = FilesAccessDeps &
  StoreUsageMeteringDeps & {
    projectFileRepo: Pick<ProjectFileRepo, "usageByProject">;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  };

/**
 * The project's file count and bytes, with the caps: the plan's file cap,
 * the file size limit and the org's storage cap (shared with artifacts,
 * logs, sessions and the store). Needs `files:read`.
 */
export const getProjectFilesUsage = async (
  actor: FilesActor,
  input: GetProjectFilesUsageInput,
  deps: GetProjectFilesUsageDeps,
): Promise<ProjectFilesUsageContract> => {
  const parsed = getProjectFilesUsageInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  if (actor.kind === "user") {
    await requireFilesAccess(
      actor,
      projectId,
      PROJECT_FILES_ROOT,
      "read",
      deps,
      deps.dbExecutor,
    );
  } else {
    const [grant] = actor.grants;
    await requireFilesAccess(
      actor,
      projectId,
      grant?.path ?? PROJECT_FILES_ROOT,
      "read",
      deps,
      deps.dbExecutor,
    );
  }
  const usage = await deps.projectFileRepo.usageByProject(
    projectId,
    deps.dbExecutor,
  );
  const plan = await loadStorePlan(
    projectId,
    deps.timeProvider.now(),
    deps,
    deps.dbExecutor,
  );
  return {
    ...usage,
    limits: {
      maxFiles: plan.limits.maxProjectFilesPerProject,
      maxFileSizeBytes: PROJECT_FILE_LIMITS.maxFileSizeBytes,
      maxStorageBytes: plan.limits.maxStorageBytes,
    },
  };
};
