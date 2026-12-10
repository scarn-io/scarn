import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  listConcurrencyGroupsInputSchema,
  type ConcurrencyGroupContract,
  type ListConcurrencyGroupsInput,
} from "../contracts/concurrency-group-contracts";
import { concurrencyGroupToContract } from "./concurrency-group-contract-mapper";
import type {
  ConcurrencyGroupReferences,
  ConcurrencyGroupRepo,
} from "./concurrency-group-repo";

/**
 * `GET /projects/:projectId/concurrency-groups`: the project's groups that
 * aren't deleted, by kind and name, with how many Tasks hold and wait for a
 * place, and the steps and schedules that use each (`usedBy`). Named
 * groups only unless `kind` says otherwise. Requires
 * `executions:read`.
 */
export const listConcurrencyGroups = async (
  input: ListConcurrencyGroupsInput,
  {
    userAuthz,
    concurrencyGroupRepo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<ConcurrencyGroupContract[]> => {
  const { projectId, kind } = listConcurrencyGroupsInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
  });
  const rows = await concurrencyGroupRepo.listLiveWithCounts(
    kind === "all" ? { projectId } : { projectId, kind },
    dbExecutor,
  );
  const references = rows.some(({ group }) => group.kind === "named")
    ? await concurrencyGroupRepo.listReferencesByName(projectId, dbExecutor)
    : new Map<string, ConcurrencyGroupReferences>();
  return rows.map((row) =>
    concurrencyGroupToContract(row, references.get(row.group.name)),
  );
};
