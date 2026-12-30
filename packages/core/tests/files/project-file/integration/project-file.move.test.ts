import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { listProjectFiles } from "@/files/project-file/application/list-project-files";
import { moveProjectFiles } from "@/files/project-file/application/move-project-files";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import { getDb } from "@/lib/db";
import { projectFiles } from "@/lib/db/schema";
import {
  createFilesTestHarness,
  movableClock,
  rejectionOf,
} from "./project-file-test-support";

describe("project files: moves", () => {
  const { clock } = movableClock(new Date("2031-06-01T00:00:00.000Z"));
  const { deps, newProject, writeFile } = createFilesTestHarness(clock);

  const pathsIn = async (
    project: Awaited<ReturnType<typeof newProject>>,
    folder: string,
  ) =>
    (
      await listProjectFiles(
        project.actor,
        { projectId: project.projectId, folder },
        deps,
      )
    ).items.map((item) => item.name);

  test("a folder moves all or nothing when one destination exists", async () => {
    const project = await newProject("all-or-nothing");
    await writeFile(project, "/src/a.txt", "a");
    await writeFile(project, "/src/sub/b.txt", "b");
    await writeFile(project, "/dest/sub/b.txt", "taken");

    const refusal = await rejectionOf(
      moveProjectFiles(
        project.actor,
        { projectId: project.projectId, from: "/src", to: "/dest" },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_ALREADY_EXISTS");
    expect(await pathsIn(project, "/src")).toEqual(["sub", "a.txt"]);
    expect(await pathsIn(project, "/dest/sub")).toEqual(["b.txt"]);
  });

  test("renaming a file onto an existing file is refused", async () => {
    const project = await newProject("rename");
    await writeFile(project, "/a.txt", "a");
    await writeFile(project, "/b.txt", "b");
    const refusal = await rejectionOf(
      moveProjectFiles(
        project.actor,
        { projectId: project.projectId, from: "/a.txt", to: "/b.txt" },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_ALREADY_EXISTS");

    const renamed = await moveProjectFiles(
      project.actor,
      { projectId: project.projectId, from: "/a.txt", to: "/c.txt" },
      deps,
    );
    expect(renamed.moved.map((move) => move.to)).toEqual(["/c.txt"]);
  });

  test("moving nothing, into /runs or into itself is refused", async () => {
    const project = await newProject("refusals");
    await writeFile(project, "/f/a.txt", "a");
    const cases = [
      { from: "/missing", to: "/x", code: "FILES_NOT_FOUND" },
      { from: "/f", to: "/runs/f", code: "FILES_RESERVED_PATH" },
      { from: "/f", to: "/f/inner", code: "FILES_INVALID_PATH" },
    ];
    for (const { from, to, code } of cases) {
      const refusal = await rejectionOf(
        moveProjectFiles(
          project.actor,
          { projectId: project.projectId, from, to },
          deps,
        ),
      );
      expect(refusal.code).toBe(code);
    }
  });

  test("a folder over the move cap is refused and nothing moves", async () => {
    const project = await newProject("cap");
    const count = PROJECT_FILE_LIMITS.maxFilesPerMove + 1;
    await getDb().execute(sql`
      insert into ${projectFiles}
        (id, project_id, path, revision, object_key, size_bytes, content_type, kind, created_at, updated_at)
      select gen_random_uuid(), ${project.projectId}, '/bulk/f' || n || '.txt', 1,
        'files/x/' || n, 0, 'text/plain', 'generic', now(), now()
      from generate_series(1, ${count}) as n
    `);
    const refusal = await rejectionOf(
      moveProjectFiles(
        project.actor,
        { projectId: project.projectId, from: "/bulk", to: "/moved" },
        deps,
      ),
    );
    expect(refusal.code).toBe("FILES_MOVE_TOO_LARGE");
    expect(await pathsIn(project, "/")).toEqual(["bulk"]);
  });
});
