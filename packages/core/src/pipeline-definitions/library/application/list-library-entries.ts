import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { libraryCatalog } from "@scarn/sdk/library";
import { type LibraryEntryContract } from "../contracts/library-contracts";
import { libraryEntryToContract } from "./library-entry-contract-mapper";

/** `GET /projects/:projectId/library`: every library entry, for anyone who can read the project's pipelines. */
export const listLibraryEntries = async (
  projectId: UuidV7,
  {
    userAuthz,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<LibraryEntryContract[]> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
    dbExecutor,
  });
  return libraryCatalog.map(libraryEntryToContract);
};
