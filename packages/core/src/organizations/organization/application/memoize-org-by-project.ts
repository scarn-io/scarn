import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";

/** Finds the id of a project's owning org. `OrgRepo` satisfies it. */
export type OrgByProjectFinder = {
  findByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ id: UuidV7 } | null>;
};

/**
 * `orgRepo.findByProjectId` that resolves each project's org once. Built per
 * request, so the several steps of one operation that meter usage share the
 * lookup; never hold one across requests. `known` seeds an org id the request
 * already has (from its permission grant), so that project is never looked up.
 */
export const memoizeOrgByProject = (
  orgRepo: OrgByProjectFinder,
  known?: { projectId: UuidV7; orgId: UuidV7 },
): OrgByProjectFinder => {
  const orgs = new Map<UuidV7, Promise<{ id: UuidV7 } | null>>();
  if (known) {
    orgs.set(known.projectId, Promise.resolve({ id: known.orgId }));
  }
  return {
    findByProjectId: (projectId: UuidV7, dbExecutor?: DbExecutor) => {
      const cached = orgs.get(projectId);
      if (cached) {
        return cached;
      }
      const loading = orgRepo.findByProjectId(projectId, dbExecutor);
      orgs.set(projectId, loading);
      loading.catch(() => orgs.delete(projectId));
      return loading;
    },
  };
};
