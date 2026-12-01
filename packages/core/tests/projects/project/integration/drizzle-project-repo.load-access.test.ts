import { beforeAll, describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { getDb } from "@/lib/db";
import { projectMemberships, projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { type CoreError, ResourceNotFoundError } from "@/lib/errors";
import { ANONYMOUS_ACTOR_ID } from "@/access/authorization/anonymous-actor";
import { ProjectAuthorizationService } from "@/access/authorization/infra/project-authorization-service";
import { DrizzleProjectRepo } from "@/projects/project/infra/drizzle-project-repo";

/**
 * `loadAccess` against real Postgres: one query returning the project's
 * visibility and only the actor's own membership, driving the same
 * permission outcomes as a full project load.
 */
describe("drizzle project repo loadAccess", () => {
  const repo = new DrizzleProjectRepo();
  const readerId = createUuidV7();
  const writerId = createUuidV7();
  const strangerId = createUuidV7();
  const orgId = createUuidV7();
  let privateProjectId: UuidV7;
  let publicProjectId: UuidV7;

  const insertProject = async (visibility: "private" | "public") => {
    const id = createUuidV7();
    await getDb()
      .insert(projects)
      .values({
        id,
        name: `Load access ${visibility}`,
        slug: `load-access-${crypto.randomUUID()}`,
        gitUrl: "https://github.com/example/test-project.git",
        createdByUserId: writerId,
        orgId,
        visibility,
      });
    await getDb()
      .insert(projectMemberships)
      .values([
        { projectId: id, userId: readerId, role: "read" },
        { projectId: id, userId: writerId, role: "write" },
      ]);
    return id;
  };

  beforeAll(async () => {
    privateProjectId = await insertProject("private");
    publicProjectId = await insertProject("public");
  });

  const errorFrom = async (run: () => Promise<unknown>): Promise<unknown> => {
    try {
      await run();
    } catch (caught: unknown) {
      return caught;
    }
    return null;
  };

  concurrentTest(
    "returns the org, the visibility and only the actor's membership",
    async () => {
      const access = await repo.loadAccess(privateProjectId, writerId);

      expect(access?.orgId).toBe(orgId);
      expect(access?.visibility).toBe("private");
      expect(access?.membership?.userId).toBe(writerId);
      expect(access?.membership?.projectId).toBe(privateProjectId);
      expect(access?.membership?.role).toBe("write");
    },
  );

  concurrentTest("returns a null membership for a non-member", async () => {
    const access = await repo.loadAccess(publicProjectId, strangerId);

    expect(access).toEqual({
      orgId,
      visibility: "public",
      membership: null,
    });
  });

  concurrentTest("returns null for a missing project", async () => {
    expect(await repo.loadAccess(createUuidV7(), writerId)).toBeNull();
  });

  concurrentTest("runs inside the caller's transaction", async () => {
    const access = await getDb().transaction((tx) =>
      repo.loadAccess(privateProjectId, readerId, tx),
    );

    expect(access?.membership?.role).toBe("read");
  });

  concurrentTest("grants a member holding the permission", async () => {
    const service = new ProjectAuthorizationService(writerId, repo);

    const grant = await service.requireProjectPermission({
      projectId: privateProjectId,
      permission: "work-items:write",
    });

    expect(grant.membership?.userId).toBe(writerId);
    expect(grant.isPublicNonMemberGrant).toBe(false);
  });

  concurrentTest(
    "denies a member whose role lacks the permission with 403",
    async () => {
      const service = new ProjectAuthorizationService(readerId, repo);

      const error = await errorFrom(() =>
        service.requireProjectPermission({
          projectId: privateProjectId,
          permission: "work-items:write",
        }),
      );

      expect((error as CoreError).status).toBe(403);
    },
  );

  concurrentTest(
    "denies a non-member on a private project with 403",
    async () => {
      const service = new ProjectAuthorizationService(strangerId, repo);

      const error = await errorFrom(() =>
        service.requireProjectPermission({
          projectId: privateProjectId,
          permission: "work-items:read",
        }),
      );

      expect((error as CoreError).status).toBe(403);
    },
  );

  concurrentTest("grants a non-member read on a public project", async () => {
    const service = new ProjectAuthorizationService(strangerId, repo);

    const grant = await service.requireProjectPermission({
      projectId: publicProjectId,
      permission: "work-items:read",
    });

    expect(grant).toEqual({
      orgId,
      membership: null,
      isPublicNonMemberGrant: true,
    });
  });

  concurrentTest(
    "denies the anonymous actor on a private project with 401",
    async () => {
      const service = new ProjectAuthorizationService(ANONYMOUS_ACTOR_ID, repo);

      const error = await errorFrom(() =>
        service.requireProjectPermission({
          projectId: privateProjectId,
          permission: "work-items:read",
        }),
      );

      expect((error as CoreError).status).toBe(401);
    },
  );

  concurrentTest("reports a missing project as not found", async () => {
    const service = new ProjectAuthorizationService(writerId, repo);

    const error = await errorFrom(() =>
      service.requireProjectPermission({
        projectId: createUuidV7(),
        permission: "work-items:read",
      }),
    );

    expect(error).toBeInstanceOf(ResourceNotFoundError);
  });
});
