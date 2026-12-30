import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createFileUpload } from "@/files/project-file/application/create-file-upload";
import { getProjectFile } from "@/files/project-file/application/get-project-file";
import { pruneAbandonedFileUploads } from "@/files/project-file/application/prune-abandoned-file-uploads";
import { recordFileUpload } from "@/files/project-file/application/record-file-upload";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { FILE_UPLOAD_RECORD_WINDOW_SECONDS } from "@/files/project-file/domain/project-file-upload";
import { getDb } from "@/lib/db";
import { projectFileUploads } from "@/lib/db/schema";
import {
  createFilesTestHarness,
  movableClock,
  rejectionOf,
} from "./project-file-test-support";

/**
 * Writes: the overwrite rule, `ifRevision`, the recorded size against the
 * object, and uploads that are never recorded. Not concurrent: the prune
 * test moves the shared clock.
 */
describe("project files: writes", () => {
  const { clock, advanceSeconds } = movableClock(
    new Date("2031-05-01T00:00:00.000Z"),
  );
  const {
    appContext,
    deps,
    objectStore,
    newProject,
    writeFile,
    putToUploadUrl,
    readObject,
  } = createFilesTestHarness(clock);

  const upload = async (
    project: { projectId: UuidV7; actor: FilesActor },
    path: string,
    sizeBytes: number,
    ifRevision?: number,
  ) =>
    await createFileUpload(
      project.actor,
      { projectId: project.projectId, path, sizeBytes, ifRevision },
      deps,
    );

  test("ifRevision 0 creates only; a stale ifRevision is refused at upload and at record", async () => {
    const project = await newProject("revision");
    await writeFile(project, "/a.txt", "one", { ifRevision: 0 });

    const createOnly = await rejectionOf(upload(project, "/a.txt", 3, 0));
    expect(createOnly.code).toBe("FILES_REVISION_CONFLICT");

    const first = await upload(project, "/a.txt", 3, 1);
    const second = await upload(project, "/a.txt", 3, 1);
    await putToUploadUrl(first.uploadUrl, "two");
    await putToUploadUrl(second.uploadUrl, "tri");
    await recordFileUpload(
      project.actor,
      { projectId: project.projectId, uploadId: first.uploadId, sizeBytes: 3 },
      deps,
    );
    const stale = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: second.uploadId,
          sizeBytes: 3,
        },
        deps,
      ),
    );
    expect(stale.code).toBe("FILES_REVISION_CONFLICT");
    expect(
      await getProjectFile(
        project.actor,
        { projectId: project.projectId, path: "/a.txt" },
        deps,
      ),
    ).toMatchObject({ revision: 2, sizeBytes: 3 });
  });

  test("a step without overwrite may only create new files", async () => {
    const project = await newProject("create-only");
    await writeFile(project, "/out/a.txt", "one");
    const step: FilesActor = {
      kind: "taskRun",
      taskRunId: parseUuidV7("01900000-0000-7000-8000-000000000001"),
      projectId: project.projectId,
      pipelineRunId: null,
      claimedByUserId:
        project.actor.kind === "user" ? project.actor.userAuthz.actorId : null,
      grants: [{ action: "write", path: "/out" }],
    };
    const refusal = await rejectionOf(
      createFileUpload(
        step,
        { projectId: project.projectId, path: "/out/a.txt", sizeBytes: 3 },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_ALREADY_EXISTS");
  });

  test("a file over the size limit is refused", async () => {
    const project = await newProject("too-large");
    const refusal = await rejectionOf(
      upload(project, "/big.bin", PROJECT_FILE_LIMITS.maxFileSizeBytes + 1),
    );
    expect(refusal.code).toBe("FILES_FILE_TOO_LARGE");
  });

  test("a recorded size that doesn't match the object, or no object, is refused and leaves no file", async () => {
    const project = await newProject("size");
    const pending = await upload(project, "/s.txt", 5);
    const missing = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: pending.uploadId,
          sizeBytes: 5,
        },
        deps,
      ),
    );
    expect(missing.code).toBe("FILES_SIZE_MISMATCH");

    await putToUploadUrl(pending.uploadUrl, "longer than five");
    const mismatch = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: pending.uploadId,
          sizeBytes: 5,
        },
        deps,
      ),
    );
    expect(mismatch.code).toBe("FILES_SIZE_MISMATCH");
    const notFound = await rejectionOf(
      getProjectFile(
        project.actor,
        { projectId: project.projectId, path: "/s.txt" },
        deps,
      ),
    );
    expect(notFound.code).toBe("FILES_NOT_FOUND");
  });

  test("an overwrite whose upload failed keeps the old file", async () => {
    const project = await newProject("failed-overwrite");
    const original = await writeFile(project, "/keep.txt", "original");
    const before = await appContext.projectFileRepo.findById(
      project.projectId,
      parseUuidV7(original.id),
    );

    const pending = await upload(project, "/keep.txt", 3);
    const refusal = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: pending.uploadId,
          sizeBytes: 3,
        },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_SIZE_MISMATCH");
    expect(
      await getProjectFile(
        project.actor,
        { projectId: project.projectId, path: "/keep.txt" },
        deps,
      ),
    ).toMatchObject({ revision: 1, sizeBytes: 8 });
    expect(await readObject(before?.objectKey ?? "")).toBe("original");
  });

  test("an upload never recorded leaves no file, and the prune deletes its object", async () => {
    const project = await newProject("abandoned");
    const pending = await upload(project, "/never.txt", 4);
    await putToUploadUrl(pending.uploadUrl, "lost");
    const objectKey = pending.uploadUrl.slice("https://store.test/put/".length);

    advanceSeconds(FILE_UPLOAD_RECORD_WINDOW_SECONDS + 1);
    const expired = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: pending.uploadId,
          sizeBytes: 4,
        },
        deps,
      ),
    );
    expect(expired.code).toBe("FILES_UPLOAD_NOT_FOUND");

    const pruned = await pruneAbandonedFileUploads({
      projectFileUploadRepo: appContext.projectFileUploadRepo,
      objectStore,
      timeProvider: clock,
    });
    expect(pruned.deleted).toBeGreaterThanOrEqual(1);
    expect(await readObject(objectKey)).toBeNull();
    expect(
      await getDb()
        .select()
        .from(projectFileUploads)
        .where(eq(projectFileUploads.id, pending.uploadId)),
    ).toEqual([]);
    const notFound = await rejectionOf(
      getProjectFile(
        project.actor,
        { projectId: project.projectId, path: "/never.txt" },
        deps,
      ),
    );
    expect(notFound.code).toBe("FILES_NOT_FOUND");
  });
});
