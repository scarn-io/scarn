import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import {
  readProjectPresence,
  type ReadProjectPresenceDeps,
} from "@scarn/core/machines/machine/application/read-project-presence";
import { providersToContract } from "@scarn/core/machines/machine/application/machine-contract-mapper";
import type { ProjectSetupStatusContract } from "../contracts/project-setup-status-contracts";
import type { ProjectRepo } from "./project-repo";

export type GetProjectSetupStatusDeps = Omit<
  ReadProjectPresenceDeps,
  "dbExecutor"
> & {
  userAuthz: Pick<UserAuthorizationService, "actorId" | "requireProjectMember">;
  projectRepo: Pick<ProjectRepo, "load">;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "hasPublishedVersion">;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * A project's setup status for its members (ADR 0028, plan decisions 6–7):
 * the project, its presence, the caller's own machines by name, other
 * members' online machines as a count only, and whether a pipeline was ever
 * published. Non-members get the same 404 as a missing project, public or
 * not, so machine details never leave the project.
 */
export const getProjectSetupStatus = async (
  projectId: UuidV7,
  deps: GetProjectSetupStatusDeps,
): Promise<ProjectSetupStatusContract> => {
  const { userAuthz, dbExecutor } = deps;
  await userAuthz.requireProjectMember(projectId, dbExecutor);
  const project = await deps.projectRepo.load(projectId, dbExecutor);
  if (!project) {
    throw new ResourceNotFoundError("Project", projectId);
  }

  const [presence, firstPipelinePublished] = await Promise.all([
    readProjectPresence(project, deps),
    deps.pipelineGraphRepo.hasPublishedVersion(projectId, dbExecutor),
  ]);

  const mine = presence.machines.filter(
    ({ machine }) => machine.userId === userAuthz.actorId,
  );
  const othersOnline = presence.machines.filter(
    ({ machine, online }) =>
      machine.userId !== userAuthz.actorId && online === true,
  ).length;

  return {
    project: {
      createdAt: project.createdAt?.toISOString() ?? null,
      origin: null,
    },
    presence: presence.presence,
    mine: mine.map(({ machine, online }) => ({
      machineId: machine.machineId,
      name: machine.name,
      online,
      providers: providersToContract(machine.providers),
    })),
    others: { online: othersOnline },
    firstPipelinePublished,
  };
};
