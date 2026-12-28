import { describe, expect, test } from "bun:test";
import { ProjectAuthorizationService } from "@scarn/core/access/authorization/infra/project-authorization-service";
import { SystemAuthorizationService } from "@scarn/core/access/authorization/infra/system-authorization-service";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ResourceNotFoundError, CoreError } from "@scarn/core/lib/errors";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ANONYMOUS_ACTOR_ID } from "@scarn/core/access/authorization/anonymous-actor";

const projectId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f12");
const orgId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f13");
const memberId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f14");
const outsiderId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f15");

const publicProject = ProjectEntity.create({
  id: projectId,
  name: "Test project",
  slug: "test-project",
  gitUrl: "https://github.com/acme/test-project.git",
  createdByUserId: memberId,
  orgId,
  visibility: "public",
  memberships: [{ projectId, userId: memberId, role: "read" }],
});

const makeFakeRepo = (
  project: ProjectEntity | null = publicProject,
): ProjectRepo => ({
  load: () => Promise.resolve(project),
  loadForUpdate: () => Promise.resolve(project),
  loadAccess: (_id, userId) =>
    Promise.resolve(project?.accessFor(userId) ?? null),
  loadMany: () => Promise.resolve([]),
  listByUser: () => Promise.resolve([]),
  loadByOrgAndSlug: () => Promise.resolve(null),
  listSlugsByOrg: () => Promise.resolve([]),
  create: (entity) => Promise.resolve(entity),
  save: (entity) => Promise.resolve(entity),
});

const captureError = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (caught: unknown) {
    return caught;
  }
  return null;
};

describe("requireProjectMember", () => {
  test("returns the membership for a project member", async () => {
    const service = new ProjectAuthorizationService(memberId, makeFakeRepo());

    const membership = await service.requireProjectMember(projectId);

    expect(membership.userId).toBe(memberId);
    expect(membership.projectId).toBe(projectId);
  });

  test("throws ResourceNotFoundError for a non-member of a public project", async () => {
    const service = new ProjectAuthorizationService(outsiderId, makeFakeRepo());

    const error = await captureError(() =>
      service.requireProjectMember(projectId),
    );

    expect(error).toBeInstanceOf(ResourceNotFoundError);
  });

  test("throws ResourceNotFoundError for a missing project", async () => {
    const service = new ProjectAuthorizationService(
      memberId,
      makeFakeRepo(null),
    );

    const error = await captureError(() =>
      service.requireProjectMember(projectId),
    );

    expect(error).toBeInstanceOf(ResourceNotFoundError);
  });

  test("throws 403 for the system actor on an existing project", async () => {
    const service = new SystemAuthorizationService(makeFakeRepo());

    const error = await captureError(() =>
      service.requireProjectMember(projectId),
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error).not.toBeInstanceOf(ResourceNotFoundError);
    expect((error as CoreError).status).toBe(403);
  });
});

describe("requireProjectPermission", () => {
  const privateProject = ProjectEntity.create({
    id: projectId,
    name: "Private project",
    slug: "private-project",
    gitUrl: "https://github.com/acme/private-project.git",
    createdByUserId: memberId,
    orgId,
    memberships: [{ projectId, userId: memberId, role: "read" }],
  });

  test("reads only the actor's access, passing the executor through", async () => {
    const executor = {} as DbExecutor;
    const accessCalls: unknown[][] = [];
    const repo: ProjectRepo = {
      ...makeFakeRepo(privateProject),
      load: () => Promise.reject(new Error("load should not be called")),
      loadAccess: (...args) => {
        accessCalls.push(args);
        return Promise.resolve(privateProject.accessFor(args[1]));
      },
    };
    const service = new ProjectAuthorizationService(memberId, repo);

    const grant = await service.requireProjectPermission({
      projectId,
      permission: "work-items:read",
      dbExecutor: executor,
    });

    expect(grant.membership?.userId).toBe(memberId);
    expect(grant.isPublicNonMemberGrant).toBe(false);
    expect(accessCalls).toEqual([[projectId, memberId, executor]]);
  });

  test("throws ResourceNotFoundError for a missing project", async () => {
    const service = new ProjectAuthorizationService(
      memberId,
      makeFakeRepo(null),
    );

    const error = await captureError(() =>
      service.requireProjectPermission({
        projectId,
        permission: "work-items:read",
      }),
    );

    expect(error).toBeInstanceOf(ResourceNotFoundError);
  });

  test("throws 403 for a member whose role lacks the permission", async () => {
    const service = new ProjectAuthorizationService(
      memberId,
      makeFakeRepo(privateProject),
    );

    const error = await captureError(() =>
      service.requireProjectPermission({
        projectId,
        permission: "work-items:write",
      }),
    );

    expect((error as CoreError).status).toBe(403);
  });

  test("throws 403 for a non-member of a private project", async () => {
    const service = new ProjectAuthorizationService(
      outsiderId,
      makeFakeRepo(privateProject),
    );

    const error = await captureError(() =>
      service.requireProjectPermission({
        projectId,
        permission: "work-items:read",
      }),
    );

    expect((error as CoreError).status).toBe(403);
  });

  test("grants a non-member read on a public project as a public non-member grant", async () => {
    const service = new ProjectAuthorizationService(outsiderId, makeFakeRepo());

    const grant = await service.requireProjectPermission({
      projectId,
      permission: "work-items:read",
    });

    expect(grant).toEqual({
      orgId,
      membership: null,
      isPublicNonMemberGrant: true,
    });
  });

  test("throws 401 for the anonymous actor on a private project", async () => {
    const service = new ProjectAuthorizationService(
      ANONYMOUS_ACTOR_ID,
      makeFakeRepo(privateProject),
    );

    const error = await captureError(() =>
      service.requireProjectPermission({
        projectId,
        permission: "work-items:read",
      }),
    );

    expect((error as CoreError).status).toBe(401);
  });
});

describe("hasProjectPermission", () => {
  const writeMemberId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f0f");
  const privateProject = ProjectEntity.create({
    id: projectId,
    name: "Private project",
    slug: "private-project",
    gitUrl: "https://github.com/acme/private-project.git",
    createdByUserId: memberId,
    orgId,
    memberships: [
      { projectId, userId: memberId, role: "read" },
      { projectId, userId: writeMemberId, role: "write" },
    ],
  });

  test("is true when the role grants the permission", async () => {
    const service = new ProjectAuthorizationService(
      writeMemberId,
      makeFakeRepo(privateProject),
    );

    expect(
      await service.hasProjectPermission({
        projectId,
        permission: "secret-values:read",
      }),
    ).toBe(true);
  });

  test("is false, without throwing, when the role lacks it", async () => {
    const service = new ProjectAuthorizationService(
      memberId,
      makeFakeRepo(privateProject),
    );

    expect(
      await service.hasProjectPermission({
        projectId,
        permission: "secret-values:read",
      }),
    ).toBe(false);
  });

  test("is false for a non-member, the anonymous actor and a missing project", async () => {
    for (const service of [
      new ProjectAuthorizationService(outsiderId, makeFakeRepo(privateProject)),
      new ProjectAuthorizationService(
        ANONYMOUS_ACTOR_ID,
        makeFakeRepo(privateProject),
      ),
      new ProjectAuthorizationService(memberId, makeFakeRepo(null)),
    ]) {
      expect(
        await service.hasProjectPermission({
          projectId,
          permission: "work-items:read",
        }),
      ).toBe(false);
    }
  });
});
