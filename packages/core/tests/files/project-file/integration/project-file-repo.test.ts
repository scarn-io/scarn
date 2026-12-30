import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import type {
  ProjectFileListSort,
  ProjectFolderEntry,
} from "@/files/project-file/application/project-file-repo";
import {
  inferKind,
  projectFileObjectKey,
} from "@/files/project-file/domain/project-file";
import {
  FILES_ERROR_CODES,
  PROJECT_FILE_LIMITS,
} from "@/files/project-file/contracts/project-file-limits";
import {
  parseProjectFilePath,
  parseProjectFolderPath,
} from "@/files/project-file/contracts/project-file-path";
import { DrizzleProjectFileRepo } from "@/files/project-file/infra/drizzle-project-file-repo";
import { getDb } from "@/lib/db";
import { createAppContext } from "@/lib/di";
import { CoreError } from "@/lib/errors";
import { createScarnTreaty } from "tests/treaty";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";

const repo = new DrizzleProjectFileRepo();
const apiClient = createScarnTreaty(createApp(createAppContext()));

const createProject = async (): Promise<{
  projectId: UuidV7;
  ownerId: UuidV7;
}> => {
  const owner = await createTestUserAndSession({
    email: `files-${crypto.randomUUID()}@example.com`,
  });
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: `Files ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/files.git",
      },
      { headers: owner.authHeaders },
    ),
  );
  return {
    projectId: parseUuidV7(project.id),
    ownerId: parseUuidV7(owner.userId),
  };
};

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 20, 12, minute, 0, 0));

const writeFile = (
  projectId: UuidV7,
  path: string,
  options: {
    now?: Date;
    sizeBytes?: number;
    overwrite?: boolean;
    ifRevision?: number;
  } = {},
) => {
  const fileId = createUuidV7();
  return getDb().transaction((tx) =>
    repo.upsertWrite(tx, {
      projectId,
      path: parseProjectFilePath(path),
      newFileId: fileId,
      objectKey: projectFileObjectKey(projectId, fileId, createUuidV7()),
      sizeBytes: options.sizeBytes ?? 10,
      contentType: "text/html",
      kind: inferKind(path, "text/html"),
      overwrite: options.overwrite ?? false,
      ifRevision: options.ifRevision,
      maxFiles: null,
      updatedByUserId: null,
      updatedByTaskRunId: null,
      now: options.now ?? at(0),
    }),
  );
};

const rejectionOf = async (promise: Promise<unknown>): Promise<CoreError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CoreError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the call to be refused");
};

const names = (items: ProjectFolderEntry[]) =>
  items.map((item) => `${item.type === "folder" ? "d" : "f"}:${item.name}`);

const listAll = async (
  projectId: UuidV7,
  folder: string,
  sort: ProjectFileListSort,
  limit: number,
) => {
  const pages: ProjectFolderEntry[][] = [];
  let after;
  do {
    const page = await repo.listFolder(
      projectId,
      parseProjectFolderPath(folder),
      { after, limit, sort },
    );
    pages.push(page.items);
    after = page.nextAfter ?? undefined;
  } while (after);
  return pages;
};

describe("project file repo", () => {
  let projectId: UuidV7;

  beforeAll(async () => {
    ({ projectId } = await createProject());
    await writeFile(projectId, "/b.html", { now: at(1), sizeBytes: 1 });
    await writeFile(projectId, "/a.html", { now: at(5), sizeBytes: 2 });
    await writeFile(projectId, "/reports/x.html", { now: at(2), sizeBytes: 3 });
    await writeFile(projectId, "/reports/deep/y.html", {
      now: at(9),
      sizeBytes: 4,
    });
    await writeFile(projectId, "/archive/z.html", { now: at(3), sizeBytes: 5 });
    await writeFile(projectId, "/a_b/one.html", { now: at(4) });
    await writeFile(projectId, "/axb/two.html", { now: at(4) });
  });

  concurrentTest(
    "lists a folder's files and subfolders, each subfolder with its newest last modified, count and size",
    async () => {
      const page = await repo.listFolder(
        projectId,
        parseProjectFolderPath("/"),
        { limit: 50, sort: "name" },
      );
      expect(names(page.items)).toEqual([
        "d:a_b",
        "d:archive",
        "d:axb",
        "d:reports",
        "f:a.html",
        "f:b.html",
      ]);
      expect(page.nextAfter).toBeNull();
      const reports = page.items.find((item) => item.name === "reports");
      expect(reports).toEqual({
        type: "folder",
        name: "reports",
        path: parseProjectFolderPath("/reports"),
        updatedAt: at(9),
        fileCount: 2,
        sizeBytes: 7,
      });
      const file = page.items.find((item) => item.name === "a.html");
      expect(file?.type === "file" && file.file.path).toBe(
        parseProjectFilePath("/a.html"),
      );
      expect(file?.type === "file" && file.file.updatedAt).toEqual(at(5));
      expect(file?.type === "file" && file.file.revision).toBe(1);
    },
  );

  concurrentTest(
    "sorts by last modified, newest first, folders before files",
    async () => {
      const page = await repo.listFolder(
        projectId,
        parseProjectFolderPath("/"),
        { limit: 50, sort: "modified" },
      );
      expect(names(page.items)).toEqual([
        "d:reports",
        "d:a_b",
        "d:axb",
        "d:archive",
        "f:a.html",
        "f:b.html",
      ]);
    },
  );

  concurrentTest(
    "pages through a folder in order, by name and by last modified",
    async () => {
      for (const sort of ["name", "modified"] as const) {
        const whole = await repo.listFolder(
          projectId,
          parseProjectFolderPath("/"),
          { limit: 50, sort },
        );
        const pages = await listAll(projectId, "/", sort, 2);
        expect(pages.map((items) => items.length)).toEqual([2, 2, 2]);
        expect(names(pages.flat())).toEqual(names(whole.items));
      }
    },
  );

  concurrentTest(
    "a prefix query for /a doesn't return /ab, and _ is not a wildcard",
    async () => {
      const { projectId: own } = await createProject();
      await writeFile(own, "/a/one.html");
      await writeFile(own, "/ab/two.html");
      await writeFile(own, "/a_/three.html");
      await writeFile(own, "/ax/four.html");
      const a = await repo.listFolder(own, parseProjectFolderPath("/a"), {
        limit: 50,
        sort: "name",
      });
      expect(names(a.items)).toEqual(["f:one.html"]);
      const underscore = await repo.listFolder(
        own,
        parseProjectFolderPath("/a_"),
        { limit: 50, sort: "name" },
      );
      expect(names(underscore.items)).toEqual(["f:three.html"]);
    },
  );

  concurrentTest(
    "writes apply the overwrite rule and ifRevision, and return the replaced object",
    async () => {
      const { projectId: own } = await createProject();
      const first = await writeFile(own, "/r.html", { ifRevision: 0 });
      expect(first.replaced).toBeNull();
      expect(first.file.revision).toBe(1);

      expect((await rejectionOf(writeFile(own, "/r.html"))).code).toBe(
        FILES_ERROR_CODES.alreadyExists,
      );
      expect(
        (
          await rejectionOf(
            writeFile(own, "/r.html", { overwrite: true, ifRevision: 2 }),
          )
        ).code,
      ).toBe(FILES_ERROR_CODES.revisionConflict);

      const second = await writeFile(own, "/r.html", {
        overwrite: true,
        ifRevision: 1,
        sizeBytes: 99,
        now: at(30),
      });
      expect(second.file.id).toBe(first.file.id);
      expect(second.file.revision).toBe(2);
      expect(second.file.updatedAt).toEqual(at(30));
      expect(second.replaced).toEqual({
        objectKey: first.file.objectKey,
        sizeBytes: 10,
      });
      expect(await repo.usageByProject(own)).toEqual({ files: 1, bytes: 99 });
    },
  );

  concurrentTest(
    "moves a folder keeping ids, and refuses when a destination exists",
    async () => {
      const { projectId: own } = await createProject();
      const x = await writeFile(own, "/src/x.html");
      await writeFile(own, "/src/sub/y.html");
      await writeFile(own, "/srcx/z.html");
      await writeFile(own, "/taken/x.html");

      const refusal = await rejectionOf(
        getDb().transaction((tx) =>
          repo.movePrefix(
            tx,
            own,
            parseProjectFolderPath("/src"),
            parseProjectFolderPath("/taken"),
            PROJECT_FILE_LIMITS.maxFilesPerMove,
          ),
        ),
      );
      expect(refusal.code).toBe(FILES_ERROR_CODES.alreadyExists);
      expect(
        await repo.findByPath(own, parseProjectFilePath("/src/sub/y.html")),
      ).not.toBeNull();

      const moved = await getDb().transaction((tx) =>
        repo.movePrefix(
          tx,
          own,
          parseProjectFolderPath("/src"),
          parseProjectFolderPath("/dest/inner"),
          PROJECT_FILE_LIMITS.maxFilesPerMove,
        ),
      );
      expect(moved.map((move): string => move.to).sort()).toEqual([
        "/dest/inner/sub/y.html",
        "/dest/inner/x.html",
      ]);
      const after = await repo.findById(own, x.file.id);
      expect(after?.path).toBe(parseProjectFilePath("/dest/inner/x.html"));
      expect(
        await repo.findByPath(own, parseProjectFilePath("/srcx/z.html")),
      ).not.toBeNull();
    },
  );

  concurrentTest("deletes by path and reports usage", async () => {
    const { projectId: own } = await createProject();
    await writeFile(own, "/one.html", { sizeBytes: 5 });
    await writeFile(own, "/two.html", { sizeBytes: 7 });
    const deleted = await getDb().transaction((tx) =>
      repo.deleteByPaths(tx, own, [
        parseProjectFilePath("/one.html"),
        parseProjectFilePath("/missing.html"),
      ]),
    );
    expect(deleted.map((file) => file.path)).toEqual([
      parseProjectFilePath("/one.html"),
    ]);
    expect(await repo.usageByProject(own)).toEqual({ files: 1, bytes: 7 });
  });
});
