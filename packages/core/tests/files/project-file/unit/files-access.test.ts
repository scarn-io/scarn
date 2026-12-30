import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { CoreError } from "@/lib/errors";
import { requireFilesAccess } from "@/files/project-file/application/files-access";
import type {
  FilesActor,
  FilesGrant,
} from "@/files/project-file/domain/files-actor";
import { FILES_ERROR_CODES } from "@/files/project-file/contracts/project-file-limits";

const fakeAuthz = (
  actorId: UuidV7,
  permissions: readonly string[],
  checked: string[] = [],
): UserAuthorizationService => ({
  actorId,
  hasProjectPermission: () => Promise.resolve(false),
  requireProjectPermission: ({ permission }) => {
    checked.push(permission);
    if (!permissions.includes(permission)) {
      return Promise.reject(
        new CoreError({
          code: "PROJECT_FORBIDDEN",
          message: `missing ${permission}`,
          status: 403,
        }),
      );
    }
    return Promise.resolve({} as never);
  },
  requirePermissionOnProject: () => ({}) as never,
  requireProjectMember: () => Promise.resolve({} as never),
});

const setup = (options: {
  grants: readonly FilesGrant[];
  claimingUserPermissions: readonly string[];
}) => {
  const projectId = createUuidV7();
  const taskRunId = createUuidV7();
  const claimedByUserId = createUuidV7();
  const checked: string[] = [];
  const actor: FilesActor = {
    kind: "taskRun",
    taskRunId,
    projectId,
    pipelineRunId: createUuidV7(),
    claimedByUserId,
    grants: options.grants,
  };
  const deps = {
    createUserAuthorizationService: (id: UuidV7) =>
      fakeAuthz(id, options.claimingUserPermissions, checked),
  };
  return { projectId, taskRunId, claimedByUserId, actor, deps, checked };
};

const codeOf = async (promise: Promise<unknown>): Promise<string | null> => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof CoreError ? error.code : String(error);
  }
};

describe("requireFilesAccess for a person", () => {
  concurrentTest("checks files:read to read", async () => {
    const userId = createUuidV7();
    const checked: string[] = [];
    const writer = await requireFilesAccess(
      { kind: "user", userAuthz: fakeAuthz(userId, ["files:read"], checked) },
      createUuidV7(),
      "/a.md",
      "read",
      { createUserAuthorizationService: () => fakeAuthz(userId, []) },
    );
    expect(checked).toEqual(["files:read"]);
    expect(writer).toEqual({
      updatedByUserId: userId,
      updatedByTaskRunId: null,
    });
  });

  concurrentTest(
    "checks files:write to write, overwrite and delete",
    async () => {
      for (const action of ["write", "overwrite", "delete"] as const) {
        const userId = createUuidV7();
        const checked: string[] = [];
        await requireFilesAccess(
          {
            kind: "user",
            userAuthz: fakeAuthz(userId, ["files:write"], checked),
          },
          createUuidV7(),
          "/a.md",
          action,
          { createUserAuthorizationService: () => fakeAuthz(userId, []) },
        );
        expect(checked).toEqual(["files:write"]);
      }
    },
  );

  concurrentTest("refuses a reader who tries to write", async () => {
    const userId = createUuidV7();
    expect(
      await codeOf(
        requireFilesAccess(
          { kind: "user", userAuthz: fakeAuthz(userId, ["files:read"]) },
          createUuidV7(),
          "/a.md",
          "write",
          { createUserAuthorizationService: () => fakeAuthz(userId, []) },
        ),
      ),
    ).toBe("PROJECT_FORBIDDEN");
  });
});

describe("requireFilesAccess for a Task run", () => {
  concurrentTest(
    "allows a covered write and records the run and claiming user",
    async () => {
      const { actor, projectId, taskRunId, claimedByUserId, deps, checked } =
        setup({
          grants: [{ action: "write", path: "/reports" }],
          claimingUserPermissions: ["files:read", "files:write"],
        });
      const writer = await requireFilesAccess(
        actor,
        projectId,
        "/reports/x/a.html",
        "write",
        deps,
      );
      expect(checked).toEqual(["files:write"]);
      expect(writer).toEqual({
        updatedByUserId: claimedByUserId,
        updatedByTaskRunId: taskRunId,
      });
    },
  );

  concurrentTest(
    "refuses a path outside the grant with FILES_GRANT_MISSING",
    async () => {
      const { actor, projectId, deps, checked } = setup({
        grants: [{ action: "write", path: "/reports" }],
        claimingUserPermissions: ["files:read", "files:write"],
      });
      expect(
        await codeOf(
          requireFilesAccess(
            actor,
            projectId,
            "/reports-old/c.html",
            "write",
            deps,
          ),
        ),
      ).toBe(FILES_ERROR_CODES.grantMissing);
      expect(checked).toEqual([]);
    },
  );

  concurrentTest("refuses an overwrite the grant doesn't allow", async () => {
    const { actor, projectId, deps } = setup({
      grants: [{ action: "write", path: "/" }],
      claimingUserPermissions: ["files:write"],
    });
    expect(
      await codeOf(
        requireFilesAccess(actor, projectId, "/a.md", "overwrite", deps),
      ),
    ).toBe(FILES_ERROR_CODES.grantMissing);
  });

  concurrentTest(
    "refuses when the claiming user lacks the permission",
    async () => {
      const { actor, projectId, deps } = setup({
        grants: [{ action: "delete", path: "/" }],
        claimingUserPermissions: ["files:read"],
      });
      expect(
        await codeOf(
          requireFilesAccess(actor, projectId, "/a.md", "delete", deps),
        ),
      ).toBe("PROJECT_FORBIDDEN");
    },
  );

  concurrentTest(
    "reads its own run's output without a grant, still checking the claiming user",
    async () => {
      const { actor, projectId, deps, checked } = setup({
        grants: [],
        claimingUserPermissions: ["files:read"],
      });
      await requireFilesAccess(
        actor,
        projectId,
        "/runs/Build/r1/step/out.json",
        "read",
        deps,
        undefined,
        { ownRunOutput: true },
      );
      expect(checked).toEqual(["files:read"]);
      expect(
        await codeOf(
          requireFilesAccess(
            actor,
            projectId,
            "/runs/Build/r1/step/out.json",
            "read",
            deps,
          ),
        ),
      ).toBe(FILES_ERROR_CODES.grantMissing);
    },
  );

  concurrentTest(
    "ownRunOutput never lets a run write without a grant",
    async () => {
      const { actor, projectId, deps } = setup({
        grants: [],
        claimingUserPermissions: ["files:write"],
      });
      expect(
        await codeOf(
          requireFilesAccess(
            actor,
            projectId,
            "/a.md",
            "write",
            deps,
            undefined,
            {
              ownRunOutput: true,
            },
          ),
        ),
      ).toBe(FILES_ERROR_CODES.grantMissing);
    },
  );

  concurrentTest("hides another project", async () => {
    const { actor, deps } = setup({
      grants: [{ action: "read", path: "/" }],
      claimingUserPermissions: ["files:read"],
    });
    expect(
      await codeOf(
        requireFilesAccess(actor, createUuidV7(), "/a.md", "read", deps),
      ),
    ).not.toBeNull();
  });
});
