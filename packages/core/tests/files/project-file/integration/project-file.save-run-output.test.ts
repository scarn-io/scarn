import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getProjectFile } from "@/files/project-file/application/get-project-file";
import { saveRunOutputToFiles } from "@/files/project-file/application/save-run-output-to-files";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import {
  PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE,
  type ProjectFileWrittenDomainEvent,
} from "@/files/project-file/domain/project-file-written.domain-event";
import { getDb } from "@/lib/db";
import { projectFiles, taskArtifactBundles } from "@/lib/db/schema";
import { UsageLimitExceededError } from "@/lib/errors";
import { createRunOutputsSeeder } from "tests/files/run-outputs/integration/run-outputs-test-support";
import {
  createFilesTestHarness,
  movableClock,
  rejectionOf,
} from "./project-file-test-support";

const FREE_STORAGE_CAP = PLAN_LIMITS_CONFIG.free.maxStorageBytes;

type Project = { projectId: UuidV7; orgId: UuidV7; actor: FilesActor };

describe("project files: save a run output to Files", () => {
  const { clock, advanceSeconds } = movableClock(
    new Date("2031-08-01T00:00:00.000Z"),
  );
  const {
    deps,
    objectStore,
    newProject,
    writeFile,
    readObject,
    meterBytes,
    appContext,
  } = createFilesTestHarness(clock);

  const userActor = (project: Project) =>
    project.actor as Extract<FilesActor, { kind: "user" }>;

  /** A Task run with artifacts at `paths` whose stored bytes are `body:<path>`. */
  const seedOutputs = async (
    project: Project,
    paths: string[],
    options: { compress?: boolean; bundle?: string } = {},
  ) => {
    const seeder = createRunOutputsSeeder(project.projectId);
    const { taskRunId } = await seeder.taskRun();
    const bundleId = options.bundle
      ? await seeder.bundle(taskRunId, options.bundle)
      : undefined;
    const artifactIds: UuidV7[] = [];
    for (const path of paths) {
      const relativeStorePath = options.bundle
        ? `${options.bundle}/${path}`
        : path;
      artifactIds.push(
        await seeder.artifact(taskRunId, relativeStorePath, clock.now(), {
          ...(bundleId ? { bundleId } : {}),
        }),
      );
      await objectStore.putObject({
        key: `artifacts/${project.projectId}/${taskRunId}/${relativeStorePath}`,
        body: `body:${path}`,
        contentType: "text/html",
        compress: options.compress,
      });
    }
    return { taskRunId, artifactIds, bundleId };
  };

  const save = async (
    project: Project,
    source: { artifactId?: UuidV7; bundleId?: UuidV7 },
    destination: string,
    ifRevision?: number,
  ) =>
    await saveRunOutputToFiles(
      userActor(project),
      { projectId: project.projectId, ...source, destination, ifRevision },
      deps,
    );

  test("copies one artifact to a file, recording the person and the source run", async () => {
    const project = await newProject("save-one");
    const { taskRunId, artifactIds } = await seedOutputs(project, [
      "reports/out.html",
    ]);
    const events: string[] = [];
    appContext.domainEventDispatcher.register<ProjectFileWrittenDomainEvent>(
      PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE,
      {
        handle: (event) => {
          if (event.payload.projectId === project.projectId) {
            events.push(event.payload.path);
          }
          return Promise.resolve();
        },
      },
    );

    const { files } = await save(
      project,
      { artifactId: artifactIds[0] },
      "/kept/report.html",
    );

    expect(files).toHaveLength(1);
    const [file] = files;
    expect(file).toMatchObject({
      path: "/kept/report.html",
      revision: 1,
      sizeBytes: "body:reports/out.html".length,
      contentType: "text/plain",
      updatedByTaskRunId: taskRunId,
    });
    expect(file?.updatedByUserId).not.toBeNull();
    expect(events).toEqual(["/kept/report.html"]);
    const [row] = await getDb()
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.id, file?.id ?? ""));
    expect(row?.objectKey.startsWith(`files/${project.projectId}/`)).toBe(true);
    expect(await readObject(row?.objectKey ?? "")).toBe(
      "body:reports/out.html",
    );
    expect(await meterBytes(project.orgId)).toBe(file?.sizeBytes ?? -1);
  });

  test("a destination ending in / takes the artifact's file name", async () => {
    const project = await newProject("save-folder");
    const { artifactIds } = await seedOutputs(project, ["a/b/trace.zip"]);
    const atRoot = await save(project, { artifactId: artifactIds[0] }, "/");
    const inFolder = await save(
      project,
      { artifactId: artifactIds[0] },
      "/saved/",
    );
    expect(atRoot.files.map((file) => file.path)).toEqual(["/trace.zip"]);
    expect(inFolder.files.map((file) => file.path)).toEqual([
      "/saved/trace.zip",
    ]);
  });

  test("a gzip-stored source is saved as its plain bytes", async () => {
    const project = await newProject("save-gzip");
    const { artifactIds } = await seedOutputs(project, ["log.txt"], {
      compress: true,
    });
    const { files } = await save(
      project,
      { artifactId: artifactIds[0] },
      "/log.txt",
    );
    const [row] = await getDb()
      .select()
      .from(projectFiles)
      .where(eq(projectFiles.id, files[0]?.id ?? ""));
    expect(await readObject(row?.objectKey ?? "")).toBe("body:log.txt");
    expect(files[0]?.sizeBytes).toBe("body:log.txt".length);
  });

  test("ifRevision 0 refuses an existing file; without it the person replaces it", async () => {
    const project = await newProject("save-overwrite");
    await writeFile(project, "/out.html", "old");
    const { artifactIds } = await seedOutputs(project, ["out.html"]);

    const refused = await rejectionOf(
      save(project, { artifactId: artifactIds[0] }, "/out.html", 0),
    );
    expect(refused.code).toBe("FILES_REVISION_CONFLICT");
    expect(refused.meta).toMatchObject({ expected: 0, actual: 1 });

    const { files } = await save(
      project,
      { artifactId: artifactIds[0] },
      "/out.html",
      1,
    );
    expect(files[0]?.revision).toBe(2);
    expect(await meterBytes(project.orgId)).toBe("body:out.html".length);
  });

  test("a bundle is copied as a folder, keeping its paths", async () => {
    const project = await newProject("save-bundle");
    const { bundleId } = await seedOutputs(
      project,
      ["index.html", "assets/app.js"],
      { bundle: "site" },
    );
    const { files } = await save(project, { bundleId }, "/sites/latest");
    expect(files.map((file) => file.path)).toEqual([
      "/sites/latest/assets/app.js",
      "/sites/latest/index.html",
    ]);
  });

  test("a bundle with one taken path writes nothing", async () => {
    const project = await newProject("save-bundle-conflict");
    await writeFile(project, "/site/index.html", "mine");
    const { bundleId } = await seedOutputs(
      project,
      ["index.html", "other.html"],
      { bundle: "b" },
    );
    const refused = await rejectionOf(save(project, { bundleId }, "/site", 0));
    expect(refused.code).toBe("FILES_REVISION_CONFLICT");
    const other = await rejectionOf(
      getProjectFile(
        project.actor,
        { projectId: project.projectId, path: "/site/other.html" },
        deps,
      ),
    );
    expect(other.code).toBe("FILES_NOT_FOUND");
  });

  test("a bundle that isn't ready is refused", async () => {
    const project = await newProject("save-bundle-pending");
    const { bundleId } = await seedOutputs(project, ["index.html"], {
      bundle: "p",
    });
    await getDb()
      .update(taskArtifactBundles)
      .set({ status: "pending" })
      .where(eq(taskArtifactBundles.id, bundleId ?? ""));
    const refused = await rejectionOf(save(project, { bundleId }, "/p"));
    expect(refused.code).toBe("FILES_SOURCE_NOT_READY");
  });

  test("an expired output is refused with 410; another project's is not found", async () => {
    const project = await newProject("save-expired");
    const other = await newProject("save-other");
    const seeder = createRunOutputsSeeder(project.projectId);
    const { taskRunId } = await seeder.taskRun();
    const expired = await seeder.artifact(taskRunId, "gone.txt", clock.now(), {
      expired: true,
    });
    const refused = await rejectionOf(
      save(project, { artifactId: expired }, "/gone.txt"),
    );
    expect(refused.code).toBe("FILES_SOURCE_EXPIRED");
    expect(refused.status).toBe(410);

    const { artifactIds } = await seedOutputs(project, ["mine.txt"]);
    const foreign = await rejectionOf(
      save(other, { artifactId: artifactIds[0] }, "/mine.txt"),
    );
    expect(foreign.status).toBe(404);
  });

  test("an output past retention is refused even before the sweep clears it", async () => {
    const project = await newProject("save-aged");
    const { artifactIds } = await seedOutputs(project, ["old.txt"]);
    advanceSeconds(31 * 24 * 60 * 60);
    try {
      const refused = await rejectionOf(
        save(project, { artifactId: artifactIds[0] }, "/old.txt"),
      );
      expect(refused.code).toBe("FILES_SOURCE_EXPIRED");
    } finally {
      advanceSeconds(-31 * 24 * 60 * 60);
    }
  });

  test("a save past the storage cap is refused with 402 and copies nothing", async () => {
    const project = await newProject("save-cap", "free", FREE_STORAGE_CAP - 5);
    const { artifactIds } = await seedOutputs(project, ["big.txt"]);
    const refused = await rejectionOf(
      save(project, { artifactId: artifactIds[0] }, "/big.txt"),
    );
    expect(refused).toBeInstanceOf(UsageLimitExceededError);
    expect(refused.status).toBe(402);
  });

  test("a destination under /runs is refused", async () => {
    const project = await newProject("save-reserved");
    const { artifactIds } = await seedOutputs(project, ["x.txt"]);
    const refused = await rejectionOf(
      save(project, { artifactId: artifactIds[0] }, "/runs/x.txt"),
    );
    expect(refused.code).toBe("FILES_RESERVED_PATH");
  });
});
