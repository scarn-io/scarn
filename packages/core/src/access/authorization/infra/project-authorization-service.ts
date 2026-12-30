import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import {
  assertProjectAccessPermission,
  assertProjectPermission,
  resolveProjectAccessPermissionGrant,
} from "@scarn/core/projects/project/application/project-authorization";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import type { ProjectMembership } from "@scarn/core/projects/project/domain/project-membership";
import type { ProjectPermission } from "@scarn/core/projects/project/contracts/project-permission";
import type {
  UserAuthorizationService,
  RequireProjectPermissionInput,
  ProjectPermissionGrant,
} from "../application/user-authorization-service";

export class ProjectAuthorizationService implements UserAuthorizationService {
  public constructor(
    public readonly actorId: UuidV7,
    private readonly projectRepo: ProjectRepo,
  ) {}

  public async requireProjectPermission({
    projectId,
    permission,
    dbExecutor,
  }: RequireProjectPermissionInput): Promise<ProjectPermissionGrant> {
    const access = await this.projectRepo.loadAccess(
      projectId,
      this.actorId,
      dbExecutor,
    );

    if (!access) {
      throw new ResourceNotFoundError("Project", projectId);
    }

    return assertProjectAccessPermission(access, this.actorId, permission);
  }

  public async hasProjectPermission({
    projectId,
    permission,
    dbExecutor,
  }: RequireProjectPermissionInput): Promise<boolean> {
    const access = await this.projectRepo.loadAccess(
      projectId,
      this.actorId,
      dbExecutor,
    );

    return (
      access !== null &&
      resolveProjectAccessPermissionGrant(access, permission) !== null
    );
  }

  public requirePermissionOnProject(
    project: ProjectEntity,
    permission: ProjectPermission,
  ): ProjectPermissionGrant {
    return assertProjectPermission(project, this.actorId, permission);
  }

  public async requireProjectMember(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectMembership> {
    const access = await this.projectRepo.loadAccess(
      projectId,
      this.actorId,
      dbExecutor,
    );
    const membership = access?.membership;

    if (!membership) {
      throw new ResourceNotFoundError("Project", projectId);
    }

    return membership;
  }
}
