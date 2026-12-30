import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import {
  countFilesCall,
  createTaskRunFileUpload,
  deleteTaskRunFiles,
  getTaskRunFile,
  getTaskRunOutput,
  listTaskRunFiles,
  recordTaskRunFileUpload,
} from "@/files/project-file/application/task-run-files";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { parseProjectFilePath } from "@/files/project-file/contracts/project-file-path";
import { getDb } from "@/lib/db";
import { projectMemberships, taskArtifacts, taskRuns } from "@/lib/db/schema";
import type { Grant } from "@/tasks/task/contracts/grants";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  CODE_STEP_NOW,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createFilesTestHarness,
  rejectionOf,
} from "./project-file-test-support";

describe("project files from a Task run", () => {
  const timeProvider = fixedTimeProvider(CODE_STEP_NOW);
  const harness = createFilesTestHarness(timeProvider);
  const { appContext, objectStore } = harness;
  const deps = {
    ...harness.deps,
    taskRunRepo: appContext.taskRunRepo,
    artifactRepo: appContext.artifactRepo,
  };
  let projectId: UuidV7;
  let ownerId: UuidV7;
  let owner: { projectId: UuidV7; actor: FilesActor };

  beforeAll(async () => {
    const project = await harness.newProject("task-run");
    projectId = project.projectId;
    owner = project;
    if (project.actor.kind !== "user") {
      throw new Error("Expected a user actor");
    }
    ownerId = project.actor.userAuthz.actorId;
    await harness.writeFile(owner, "/shared/notes.txt", "shared");
  });

  const startRun = async (grants: Grant[], claimedByUserId = ownerId) => {
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId,
      grants,
    });
    return {
      taskRunId: parseUuidV7(claim.task.id),
      claimToken: claim.claimToken,
    };
  };

  type Run = Awaited<ReturnType<typeof startRun>>;

  const write = async (
    run: Run,
    path: string,
    body: string,
    options: { ifRevision?: number } = {},
  ) => {
    const sizeBytes = new TextEncoder().encode(body).byteLength;
    const upload = await createTaskRunFileUpload(
      run.taskRunId,
      { claimToken: run.claimToken, path, sizeBytes, ...options },
      deps,
    );
    await harness.putToUploadUrl(upload.uploadUrl, body);
    return await recordTaskRunFileUpload(
      run.taskRunId,
      { claimToken: run.claimToken, uploadId: upload.uploadId, sizeBytes },
      deps,
    );
  };

  const read = (run: Run, path: string) =>
    getTaskRunFile(run.taskRunId, { claimToken: run.claimToken, path }, deps);

  const unique = (folder: string) => `${folder}/${crypto.randomUUID()}.txt`;

  concurrentTest(
    "a grant covers its folder and below, not a sibling with the same prefix",
    async () => {
      const run = await startRun([
        { resource: "files", action: "write", path: "/reports" },
        { resource: "files", action: "read", path: "/shared" },
      ]);

      const written = await write(run, unique("/reports/weekly"), "a");
      expect(written).toMatchObject({
        updatedByUserId: ownerId,
        updatedByTaskRunId: run.taskRunId,
        revision: 1,
      });
      expect(await read(run, written.path)).toMatchObject({ id: written.id });
      expect(await read(run, "/shared/notes.txt")).toMatchObject({
        revision: 1,
      });

      expect(
        await rejectionOf(write(run, unique("/reports-old"), "b")),
      ).toMatchObject({ code: "FILES_GRANT_MISSING", status: 422 });
      expect(
        await rejectionOf(write(run, unique("/shared"), "c")),
      ).toMatchObject({ code: "FILES_GRANT_MISSING" });
      expect(
        await rejectionOf(
          listTaskRunFiles(
            run.taskRunId,
            { claimToken: run.claimToken, folder: "/" },
            deps,
          ),
        ),
      ).toMatchObject({ code: "FILES_GRANT_MISSING" });
    },
  );

  concurrentTest(
    "create-only unless overwrite; delete needs a delete grant",
    async () => {
      const path = unique("/out");
      const creator = await startRun([
        { resource: "files", action: "write", path: "/out" },
      ]);
      await write(creator, path, "one");
      expect(await rejectionOf(write(creator, path, "two"))).toMatchObject({
        code: "FILES_ALREADY_EXISTS",
      });
      expect(
        await rejectionOf(
          deleteTaskRunFiles(
            creator.taskRunId,
            { claimToken: creator.claimToken, paths: [path] },
            deps,
          ),
        ),
      ).toMatchObject({ code: "FILES_GRANT_MISSING" });

      const overwriter = await startRun([
        { resource: "files", action: "write", path: "/out", overwrite: true },
        { resource: "files", action: "delete", path: "/out" },
      ]);
      expect(
        await write(overwriter, path, "two", { ifRevision: 1 }),
      ).toMatchObject({ revision: 2 });
      expect(
        await deleteTaskRunFiles(
          overwriter.taskRunId,
          { claimToken: overwriter.claimToken, paths: [path] },
          deps,
        ),
      ).toMatchObject({ deleted: [path] });
    },
  );

  concurrentTest(
    "the claiming user's permission is the ceiling on the step's grants",
    async () => {
      const reader = await createTestUserAndSession({
        email: `files-reader-${crypto.randomUUID()}@example.com`,
      });
      const readerId = parseUuidV7(reader.userId);
      await getDb()
        .insert(projectMemberships)
        .values({ projectId, userId: readerId, role: "read" });
      const run = await startRun(
        [{ resource: "files", action: "write", path: "/" }],
        readerId,
      );

      expect(await read(run, "/shared/notes.txt")).toMatchObject({
        revision: 1,
      });
      expect(
        await rejectionOf(write(run, unique("/ceiling"), "x")),
      ).toMatchObject({ code: "PROJECT_FORBIDDEN", status: 403 });

      await getDb()
        .delete(projectMemberships)
        .where(eq(projectMemberships.userId, readerId));
      expect(
        (await rejectionOf(read(run, "/shared/notes.txt"))).status,
      ).toBeGreaterThanOrEqual(400);
    },
  );

  concurrentTest(
    "a run that lost its claim can't write, even an upload it started",
    async () => {
      const run = await startRun([
        { resource: "files", action: "write", path: "/lost" },
      ]);
      const path = unique("/lost");
      const upload = await createTaskRunFileUpload(
        run.taskRunId,
        { claimToken: run.claimToken, path, sizeBytes: 1 },
        deps,
      );
      await harness.putToUploadUrl(upload.uploadUrl, "x");

      const reclaimedAt = new Date(CODE_STEP_NOW.getTime() + 120_000);
      await appContext.taskRunRepo.claim(run.taskRunId, {
        workerId: "files-lost-claim",
        claimedByUserId: ownerId,
        claimToken: `claim-${crypto.randomUUID()}`,
        claimedAt: reclaimedAt,
        startedAt: reclaimedAt,
        leaseExpiresAt: new Date(reclaimedAt.getTime() + 60_000),
      });
      const afterReclaim = {
        ...deps,
        timeProvider: fixedTimeProvider(reclaimedAt),
      };

      expect(
        await rejectionOf(
          recordTaskRunFileUpload(
            run.taskRunId,
            {
              claimToken: run.claimToken,
              uploadId: upload.uploadId,
              sizeBytes: 1,
            },
            afterReclaim,
          ),
        ),
      ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT", status: 409 });
      expect(
        await rejectionOf(
          getTaskRunFile(
            run.taskRunId,
            { claimToken: run.claimToken, path },
            afterReclaim,
          ),
        ),
      ).toMatchObject({ code: "TASK_OWNERSHIP_CONFLICT" });
      expect(
        await appContext.projectFileRepo.findByPath(
          projectId,
          parseProjectFilePath(path),
        ),
      ).toBeNull();
    },
  );

  concurrentTest(
    "the call limit refuses the next call, and a reclaim resets it",
    async () => {
      const limit = PROJECT_FILE_LIMITS.maxCallsPerTaskRun;
      const run = await startRun([
        { resource: "files", action: "read", path: "/shared" },
      ]);
      await getDb()
        .update(taskRuns)
        .set({ filesCallCount: limit - 1, storeCallCount: 0 })
        .where(eq(taskRuns.id, run.taskRunId));

      await read(run, "/shared/notes.txt");
      expect(await rejectionOf(read(run, "/shared/notes.txt"))).toMatchObject({
        code: "FILES_RUN_CALL_LIMIT",
        status: 429,
        meta: { limit },
      });
      const [counts] = await getDb()
        .select({
          files: taskRuns.filesCallCount,
          store: taskRuns.storeCallCount,
        })
        .from(taskRuns)
        .where(eq(taskRuns.id, run.taskRunId));
      expect(counts).toEqual({ files: limit, store: 0 });

      const reclaimedAt = new Date(CODE_STEP_NOW.getTime() + 120_000);
      const newToken = `claim-${crypto.randomUUID()}`;
      await appContext.taskRunRepo.claim(run.taskRunId, {
        workerId: "files-call-limit",
        claimedByUserId: ownerId,
        claimToken: newToken,
        claimedAt: reclaimedAt,
        startedAt: reclaimedAt,
        leaseExpiresAt: new Date(reclaimedAt.getTime() + 60_000),
      });
      expect(
        await countFilesCall(run.taskRunId, newToken, {
          ...deps,
          timeProvider: fixedTimeProvider(reclaimedAt),
        }),
      ).toBe(1);
    },
  );

  concurrentTest(
    "saving the run under a new claim resets the count",
    async () => {
      const run = await startRun([]);
      await getDb()
        .update(taskRuns)
        .set({ filesCallCount: 5 })
        .where(eq(taskRuns.id, run.taskRunId));
      const loaded = await appContext.taskRunRepo.load(run.taskRunId);
      if (!loaded) {
        throw new Error("Expected the run");
      }
      await appContext.taskRunRepo.save(loaded);
      expect(await countFilesCall(run.taskRunId, run.claimToken, deps)).toBe(6);

      await getDb()
        .update(taskRuns)
        .set({ claimToken: `claim-${crypto.randomUUID()}`, filesCallCount: 7 })
        .where(eq(taskRuns.id, run.taskRunId));
      await appContext.taskRunRepo.save(loaded);
      expect(await countFilesCall(run.taskRunId, run.claimToken, deps)).toBe(1);
    },
  );

  concurrentTest("a write is kept after the run fails", async () => {
    const run = await startRun([
      { resource: "files", action: "write", path: "/kept" },
    ]);
    const written = await write(run, unique("/kept"), "kept");
    const loaded = await appContext.taskRunRepo.load(run.taskRunId);
    if (!loaded) {
      throw new Error("Expected the run");
    }

    await appContext.taskRunRepo.save(
      loaded.complete("failed", CODE_STEP_NOW, {
        resultJson: null,
        errorJson: { message: "boom" },
      }),
    );

    const file = await appContext.projectFileRepo.findByPath(
      projectId,
      parseProjectFilePath(written.path),
    );
    expect(file).toMatchObject({
      id: written.id,
      revision: 1,
      updatedByTaskRunId: run.taskRunId,
    });
    expect(await harness.readObject(file?.objectKey ?? "")).toBe("kept");
  });

  concurrentTest(
    "a run reads its own outputs without a grant, not another run's",
    async () => {
      const insertArtifact = async (taskRunId: UuidV7) => {
        const id = createUuidV7();
        const objectKey = `artifacts/${id}`;
        await objectStore.putObject({ key: objectKey, body: "output" });
        await getDb()
          .insert(taskArtifacts)
          .values({
            id,
            taskRunId,
            projectId,
            relativeStorePath: "report.html",
            objectKey,
            storeRef: `memory://${objectKey}`,
            sizeBytes: 6,
            contentType: "text/html",
          });
        return id;
      };
      const run = await startRun([]);
      const other = await startRun([]);
      const own = await insertArtifact(run.taskRunId);
      const theirs = await insertArtifact(other.taskRunId);

      expect(
        await getTaskRunOutput(
          run.taskRunId,
          { claimToken: run.claimToken, artifactId: own },
          deps,
        ),
      ).toMatchObject({ id: own, taskRunId: run.taskRunId });
      expect(
        await rejectionOf(
          getTaskRunOutput(
            run.taskRunId,
            { claimToken: run.claimToken, artifactId: theirs },
            deps,
          ),
        ),
      ).toMatchObject({ code: "ARTIFACT_NOT_FOUND", status: 404 });
    },
  );
});
