import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  type PipelineDefinitionListItemContract,
  type ListPipelineDefinitionsByProjectIdInput,
  listPipelineDefinitionsByProjectIdInputSchema,
} from "../contracts/pipeline-graph-contracts";
import type { LibraryPackageInfo } from "../../setup/application/library-package-info";
import { loadSetupOwners } from "../../setup/application/setup-owners";
import type { SetupRepo } from "../../setup/application/setup-repo";
import type { PipelineGraphRepo } from "./pipeline-graph-repo";
import { pipelineGraphEntityToContract } from "./pipeline-graph-contract-mapper";

/** `GET /projects/:projectId/pipeline-definitions`: each pipeline with the setup that owns it. */
export const listPipelineGraphsByProjectId = async (
  input: ListPipelineDefinitionsByProjectIdInput,
  {
    userAuthz,
    pipelineGraphRepo,
    setupRepo,
    libraryPackageInfo,
    includeArchived,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    pipelineGraphRepo: PipelineGraphRepo;
    setupRepo: SetupRepo;
    libraryPackageInfo: LibraryPackageInfo;
    includeArchived?: boolean | undefined;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<PipelineDefinitionListItemContract[]> => {
  const projectId = listPipelineDefinitionsByProjectIdInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
  });
  const resolved = await pipelineGraphRepo.listByProjectId(
    projectId,
    { includeArchived: includeArchived ?? false },
    dbExecutor,
  );
  const ownerOf = await loadSetupOwners(
    projectId,
    resolved.map(({ handle }) => handle.setupId),
    { setupRepo, libraryPackageInfo, dbExecutor },
  );

  return resolved.map((entry) => ({
    ...pipelineGraphEntityToContract(entry),
    setup: ownerOf(entry.handle.setupId),
  }));
};
