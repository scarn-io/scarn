import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { parseProjectFilePath } from "@/files/project-file/contracts/project-file-path";
import { getDb } from "@/lib/db";
import { taskArtifacts, taskRuns } from "@/lib/db/schema";
import type { Grant } from "@/tasks/task/contracts/grants";
import {
  CODE_STEP_NOW,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createFilesRoutesHarness,
  FILES_ROUTES_BASE_URL,
  type Reply,
} from "./project-file-routes-test-support";

/**
 * A running step's Files calls over HTTP (`POST /task-runs/:id/files-*`),
 * authorized by the run's claim token alone.
 */
describe("project files routes for a Task run", () => {
  const harness = createFilesRoutesHarness(fixedTimeProvider(CODE_STEP_NOW));
  const { appContext } = harness;
  let projectId: UuidV7;
  let ownerId: UuidV7;

  beforeAll(async () => {
    const project = await harness.newProject("task-run-routes");
    projectId = project.projectId;
    if (project.actor.kind !== "user") {
      throw new Error("Expected a user actor");
    }
    ownerId = project.actor.userAuthz.actorId;
    await harness.writeFile(project, "/shared/notes.txt", "shared");
  });

  type Run = { taskRunId: UuidV7; claimToken: string };

  const startRun = async (grants: Grant[]): Promise<Run> => {
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: ownerId,
      grants,
    });
    return {
      taskRunId: parseUuidV7(claim.task.id),
      claimToken: claim.claimToken,
    };
  };

  const post = async (
    run: Run,
    route: string,
    body: Record<string, unknown> = {},
    claimToken = run.claimToken,
  ): Promise<Reply> =>
    await harness.call(
      "POST",
      `${FILES_ROUTES_BASE_URL}/task-runs/${run.taskRunId}/${route}`,
      { authorization: "" },
      { claimToken, ...body },
    );

  const write = async (run: Run, path: string, body: string) => {
    const sizeBytes = new TextEncoder().encode(body).byteLength;
    const upload = await post(run, "files-uploads", { path, sizeBytes });
    expect(upload.status).toBe(200);
    await harness.putToUploadUrl(String(upload.body["uploadUrl"]), body);
    return await post(
      run,
      `files-uploads/${String(upload.body["uploadId"])}/record`,
      { sizeBytes },
    );
  };

  const unique = (folder: string) => `${folder}/${crypto.randomUUID()}.txt`;

  concurrentTest(
    "a run lists, stats, reads, writes, moves and deletes under its grants",
    async () => {
      const run = await startRun([
        { resource: "files", action: "read", path: "/shared" },
        { resource: "files", action: "write", path: "/work" },
        { resource: "files", action: "delete", path: "/work" },
      ]);
      const folder = `/work/${crypto.randomUUID()}`;

      const written = await write(run, `${folder}/a.txt`, "aa");
      expect(written).toMatchObject({
        status: 200,
        body: {
          path: `${folder}/a.txt`,
          revision: 1,
          updatedByTaskRunId: run.taskRunId,
          updatedByUserId: ownerId,
        },
      });

      expect(
        await post(run, "files-stat", { path: "/shared/notes.txt" }),
      ).toMatchObject({ status: 200, body: { revision: 1 } });
      expect(
        await post(run, "files-download-url", { path: "/shared/notes.txt" }),
      ).toMatchObject({
        status: 200,
        body: { file: { path: "/shared/notes.txt" } },
      });
      const listed = await post(run, "files-list", { folder, limit: 1 });
      expect(listed).toMatchObject({
        status: 200,
        body: { folder, nextAfter: null },
      });

      expect(
        await post(run, "files-moves", {
          from: `${folder}/a.txt`,
          to: `${folder}/b.txt`,
        }),
      ).toMatchObject({
        status: 200,
        body: { moved: [{ to: `${folder}/b.txt` }] },
      });
      expect(
        await post(run, "files-deletes", { paths: [`${folder}/b.txt`] }),
      ).toMatchObject({
        status: 200,
        body: { deleted: [`${folder}/b.txt`], bytesFreed: 2 },
      });
    },
  );

  concurrentTest(
    "a list page's cursor is opaque, and a malformed one is refused",
    async () => {
      const run = await startRun([
        { resource: "files", action: "write", path: "/paged" },
        { resource: "files", action: "read", path: "/paged" },
      ]);
      const folder = `/paged/${crypto.randomUUID()}`;
      await write(run, `${folder}/1.txt`, "1");
      await write(run, `${folder}/2.txt`, "2");

      const first = await post(run, "files-list", { folder, limit: 1 });
      expect(typeof first.body["nextAfter"]).toBe("string");
      const second = await post(run, "files-list", {
        folder,
        limit: 1,
        after: first.body["nextAfter"],
      });
      expect(second).toMatchObject({
        status: 200,
        body: { items: [{ name: "2.txt" }], nextAfter: null },
      });

      expect(
        await post(run, "files-list", { folder, after: "!!" }),
      ).toMatchObject({ status: 422, body: { code: "FILES_INVALID_CURSOR" } });
    },
  );

  concurrentTest("a wrong or missing claim token is refused", async () => {
    const run = await startRun([
      { resource: "files", action: "read", path: "/shared" },
    ]);

    expect(
      await post(run, "files-stat", { path: "/shared/notes.txt" }, "wrong"),
    ).toMatchObject({ status: 409, body: { code: "TASK_OWNERSHIP_CONFLICT" } });
    expect(
      (
        await harness.call(
          "POST",
          `${FILES_ROUTES_BASE_URL}/task-runs/${run.taskRunId}/files-stat`,
          { authorization: "" },
          { path: "/shared/notes.txt" },
        )
      ).status,
    ).toBe(422);
  });

  concurrentTest(
    "a path no grant covers is 422 FILES_GRANT_MISSING",
    async () => {
      const run = await startRun([
        { resource: "files", action: "read", path: "/shared" },
        { resource: "files", action: "write", path: "/reports" },
      ]);

      expect(
        await post(run, "files-uploads", {
          path: unique("/reports-old"),
          sizeBytes: 1,
        }),
      ).toMatchObject({ status: 422, body: { code: "FILES_GRANT_MISSING" } });
      expect(
        await post(run, "files-uploads", {
          path: unique("/shared"),
          sizeBytes: 1,
        }),
      ).toMatchObject({ status: 422, body: { code: "FILES_GRANT_MISSING" } });
      expect(await post(run, "files-list", { folder: "/" })).toMatchObject({
        status: 422,
        body: { code: "FILES_GRANT_MISSING" },
      });
      expect(
        await post(run, "files-deletes", { paths: ["/shared/notes.txt"] }),
      ).toMatchObject({ status: 422, body: { code: "FILES_GRANT_MISSING" } });
      expect(
        await post(run, "files-moves", {
          from: "/shared/notes.txt",
          to: "/reports/notes.txt",
        }),
      ).toMatchObject({ status: 422, body: { code: "FILES_GRANT_MISSING" } });
    },
  );

  concurrentTest(
    "a run that lost its claim gets 409, even recording an upload it started",
    async () => {
      const run = await startRun([
        { resource: "files", action: "write", path: "/lost" },
      ]);
      const path = unique("/lost");
      const upload = await post(run, "files-uploads", { path, sizeBytes: 1 });
      await harness.putToUploadUrl(String(upload.body["uploadUrl"]), "x");

      await getDb()
        .update(taskRuns)
        .set({ claimToken: `claim-${crypto.randomUUID()}` })
        .where(eq(taskRuns.id, run.taskRunId));

      expect(
        await post(
          run,
          `files-uploads/${String(upload.body["uploadId"])}/record`,
          { sizeBytes: 1 },
        ),
      ).toMatchObject({
        status: 409,
        body: { code: "TASK_OWNERSHIP_CONFLICT" },
      });
      expect(
        await appContext.projectFileRepo.findByPath(
          projectId,
          parseProjectFilePath(path),
        ),
      ).toBeNull();
    },
  );

  concurrentTest(
    "every call counts, and the one past the limit is 429",
    async () => {
      const limit = PROJECT_FILE_LIMITS.maxCallsPerTaskRun;
      const run = await startRun([]);
      await getDb()
        .update(taskRuns)
        .set({ filesCallCount: limit - 2 })
        .where(eq(taskRuns.id, run.taskRunId));

      expect(
        (await post(run, "files-stat", { path: "/shared/notes.txt" })).status,
      ).toBe(422);
      expect(
        (
          await post(run, "files-run-output-download-url", {
            artifactId: createUuidV7(),
          })
        ).status,
      ).toBe(404);
      expect(
        await post(run, "files-stat", { path: "/shared/notes.txt" }),
      ).toMatchObject({
        status: 429,
        body: { code: "FILES_RUN_CALL_LIMIT", meta: { limit } },
      });
    },
  );

  concurrentTest(
    "a run reads its own outputs without a grant, not another run's",
    async () => {
      const insertArtifact = async (taskRunId: UuidV7) => {
        const id = createUuidV7();
        const objectKey = `artifacts/${id}`;
        await harness.objectStore.putObject({ key: objectKey, body: "output" });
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
        await post(run, "files-run-output-download-url", { artifactId: own }),
      ).toMatchObject({
        status: 200,
        body: {
          artifactId: own,
          taskRunId: run.taskRunId,
          relativeStorePath: "report.html",
          sizeBytes: 6,
          url: `https://store.test/get/artifacts/${own}`,
        },
      });
      expect(
        await post(run, "files-run-output-download-url", {
          artifactId: theirs,
        }),
      ).toMatchObject({ status: 404, body: { code: "ARTIFACT_NOT_FOUND" } });
    },
  );
});
