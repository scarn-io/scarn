import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { deleteProjectFiles } from "@/files/project-file/application/delete-project-files";
import {
  getProjectFile,
  getProjectFileDownloadUrl,
} from "@/files/project-file/application/get-project-file";
import { listProjectFiles } from "@/files/project-file/application/list-project-files";
import { moveProjectFiles } from "@/files/project-file/application/move-project-files";
import { PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE } from "@/files/project-file/domain/project-file-written.domain-event";
import type { DomainEvent } from "@/lib/domain-events/domain-event";
import {
  createFilesTestHarness,
  movableClock,
  rejectionOf,
} from "./project-file-test-support";

describe("project files: lifecycle", () => {
  const { clock, advanceSeconds } = movableClock(
    new Date("2031-04-01T00:00:00.000Z"),
  );
  const { appContext, deps, newProject, writeFile, readObject } =
    createFilesTestHarness(clock);
  const written: DomainEvent[] = [];
  appContext.domainEventDispatcher.register(
    PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE,
    {
      handle: (event) => {
        written.push(event);
        return Promise.resolve();
      },
    },
  );

  test("upload, list, overwrite, move and delete a file", async () => {
    const project = await newProject("lifecycle");
    const { projectId, actor } = project;

    const created = await writeFile(
      project,
      "/reports/weekly.html",
      "<p>1</p>",
    );
    expect(created).toMatchObject({
      path: "/reports/weekly.html",
      name: "weekly.html",
      revision: 1,
      sizeBytes: 8,
      contentType: "text/html",
      kind: "generic",
    });
    await writeFile(project, "/notes.txt", "hello");
    expect(
      written.some(
        (event) => (event.payload as { fileId: string }).fileId === created.id,
      ),
    ).toBe(true);

    const root = await listProjectFiles(actor, { projectId }, deps);
    expect(root.items.map((item) => [item.type, item.name])).toEqual([
      ["folder", "reports"],
      ["file", "notes.txt"],
    ]);
    const reports = await listProjectFiles(
      actor,
      { projectId, folder: "/reports" },
      deps,
    );
    expect(reports.items).toHaveLength(1);
    expect(
      (await listProjectFiles(actor, { projectId, q: "NOTE" }, deps)).items.map(
        (item) => item.name,
      ),
    ).toEqual(["notes.txt"]);

    advanceSeconds(60);
    const before = await appContext.projectFileRepo.findById(
      projectId,
      parseUuidV7(created.id),
    );
    const overwritten = await writeFile(
      project,
      "/reports/weekly.html",
      "<p>two</p>",
      { ifRevision: 1 },
    );
    expect(overwritten).toMatchObject({
      id: created.id,
      revision: 2,
      sizeBytes: 10,
    });
    expect(overwritten.updatedAt).not.toBe(created.updatedAt);
    expect(await readObject(before?.objectKey ?? "")).toBeNull();

    const download = await getProjectFileDownloadUrl(
      actor,
      { projectId, path: "/reports/weekly.html" },
      deps,
    );
    const current = await appContext.projectFileRepo.findById(
      projectId,
      parseUuidV7(created.id),
    );
    expect(download.url).toBe(
      `https://store.test/get/${current?.objectKey ?? ""}`,
    );
    expect(await readObject(current?.objectKey ?? "")).toBe("<p>two</p>");

    const moved = await moveProjectFiles(
      actor,
      { projectId, from: "/reports", to: "/archive/2031" },
      deps,
    );
    expect(moved.moved).toEqual([
      {
        id: created.id,
        from: "/reports/weekly.html",
        to: "/archive/2031/weekly.html",
      },
    ]);
    const byId = await getProjectFile(
      actor,
      { projectId, id: created.id },
      deps,
    );
    expect(byId).toMatchObject({
      path: "/archive/2031/weekly.html",
      revision: 2,
      updatedAt: overwritten.updatedAt,
    });

    const deleted = await deleteProjectFiles(
      actor,
      { projectId, paths: ["/archive/2031/weekly.html", "/missing.txt"] },
      deps,
    );
    expect(deleted).toEqual({
      deleted: ["/archive/2031/weekly.html"],
      bytesFreed: 10,
    });
    expect(await readObject(current?.objectKey ?? "")).toBeNull();
    const refusal = await rejectionOf(
      getProjectFile(actor, { projectId, id: created.id }, deps),
    );
    expect(refusal.code).toBe("FILES_NOT_FOUND");
    expect(
      (await listProjectFiles(actor, { projectId }, deps)).items.map(
        (item) => item.name,
      ),
    ).toEqual(["notes.txt"]);
  });

  test("/runs can't be written or listed as Files", async () => {
    const project = await newProject("runs");
    const refusal = await rejectionOf(writeFile(project, "/runs/x.txt", "x"));
    expect(refusal.code).toBe("FILES_RESERVED_PATH");
  });
});
