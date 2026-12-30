import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import { createFileUpload } from "@/files/project-file/application/create-file-upload";
import { deleteProjectFiles } from "@/files/project-file/application/delete-project-files";
import { getProjectFilesUsage } from "@/files/project-file/application/get-project-files-usage";
import { recordFileUpload } from "@/files/project-file/application/record-file-upload";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { getDb } from "@/lib/db";
import { projectFiles } from "@/lib/db/schema";
import { UsageLimitExceededError } from "@/lib/errors";
import {
  createFilesTestHarness,
  movableClock,
  rejectionOf,
} from "./project-file-test-support";

const FREE_STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;
const FREE_FILE_CAP = PLAN_LIMITS_CONFIG.free.maxProjectFilesPerProject;

describe("project files: usage", () => {
  const { clock } = movableClock(new Date("2031-07-01T00:00:00.000Z"));
  const { deps, newProject, writeFile, putToUploadUrl, meterBytes } =
    createFilesTestHarness(clock);

  const fill = async (projectId: string, count: number) => {
    await getDb().execute(sql`
      insert into ${projectFiles}
        (id, project_id, path, revision, object_key, size_bytes, content_type, kind, created_at, updated_at)
      select gen_random_uuid(), ${projectId}, '/filler/f' || n || '.txt', 1,
        'files/x/' || n, 0, 'text/plain', 'generic', now(), now()
      from generate_series(1, ${count}) as n
    `);
  };

  test("the meter follows writes, overwrites and deletes", async () => {
    const project = await newProject("meter");
    await writeFile(project, "/a.txt", "x".repeat(100));
    expect(await meterBytes(project.orgId)).toBe(100);
    await writeFile(project, "/b.txt", "y".repeat(20));
    expect(await meterBytes(project.orgId)).toBe(120);
    await writeFile(project, "/a.txt", "x".repeat(30));
    expect(await meterBytes(project.orgId)).toBe(50);
    await deleteProjectFiles(
      project.actor,
      { projectId: project.projectId, paths: ["/b.txt"] },
      deps,
    );
    expect(await meterBytes(project.orgId)).toBe(30);

    expect(
      await getProjectFilesUsage(
        project.actor,
        { projectId: project.projectId },
        deps,
      ),
    ).toEqual({
      files: 1,
      bytes: 30,
      limits: {
        maxFiles: FREE_FILE_CAP,
        maxFileSizeBytes: PROJECT_FILE_LIMITS.maxFileSizeBytes,
        maxStorageBytes: FREE_STORAGE_CAP,
      },
    });
  });

  test("a new file past the file cap is refused; overwriting at the cap is allowed", async () => {
    const project = await newProject("file-cap");
    await fill(project.projectId, FREE_FILE_CAP - 1);
    await writeFile(project, "/last.txt", "1");
    const refusal = await rejectionOf(writeFile(project, "/over.txt", "1"));
    expect(refusal.code).toBe("FILES_PROJECT_FULL");
    expect(refusal.status).toBe(409);
    await writeFile(project, "/last.txt", "2");
  });

  test("the cap is checked again when recording", async () => {
    const project = await newProject("file-cap-record");
    await fill(project.projectId, FREE_FILE_CAP - 1);
    const first = await createFileUpload(
      project.actor,
      { projectId: project.projectId, path: "/one.txt", sizeBytes: 1 },
      deps,
    );
    const second = await createFileUpload(
      project.actor,
      { projectId: project.projectId, path: "/two.txt", sizeBytes: 1 },
      deps,
    );
    await putToUploadUrl(first.uploadUrl, "1");
    await putToUploadUrl(second.uploadUrl, "2");
    await recordFileUpload(
      project.actor,
      { projectId: project.projectId, uploadId: first.uploadId, sizeBytes: 1 },
      deps,
    );
    const refusal = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: second.uploadId,
          sizeBytes: 1,
        },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_PROJECT_FULL");
  });

  test("growth past the org's storage cap is refused with 402, at upload and at record", async () => {
    const project = await newProject(
      "storage-cap",
      "free",
      FREE_STORAGE_CAP - 10,
    );
    const atUpload = await rejectionOf(
      createFileUpload(
        project.actor,
        { projectId: project.projectId, path: "/big.txt", sizeBytes: 11 },
        deps,
      ),
    );
    expect(atUpload).toBeInstanceOf(UsageLimitExceededError);
    expect(atUpload.status).toBe(402);

    const first = await createFileUpload(
      project.actor,
      { projectId: project.projectId, path: "/a.txt", sizeBytes: 8 },
      deps,
    );
    const second = await createFileUpload(
      project.actor,
      { projectId: project.projectId, path: "/b.txt", sizeBytes: 8 },
      deps,
    );
    await putToUploadUrl(first.uploadUrl, "x".repeat(8));
    await putToUploadUrl(second.uploadUrl, "y".repeat(8));
    await recordFileUpload(
      project.actor,
      { projectId: project.projectId, uploadId: first.uploadId, sizeBytes: 8 },
      deps,
    );
    const atRecord = await rejectionOf(
      recordFileUpload(
        project.actor,
        {
          projectId: project.projectId,
          uploadId: second.uploadId,
          sizeBytes: 8,
        },
        deps,
      ),
    );
    expect(atRecord.status).toBe(402);
    expect(await meterBytes(project.orgId)).toBe(FREE_STORAGE_CAP - 2);
  });
});
