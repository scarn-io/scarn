import { describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { deleteProjectFiles } from "@/files/project-file/application/delete-project-files";
import { moveProjectFiles } from "@/files/project-file/application/move-project-files";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { indexFileContent } from "@/files/search/application/index-file-content";
import { searchProjectFiles } from "@/files/search/application/search-project-files";
import type { SearchProjectFilesInput } from "@/files/search/contracts/files-search-contracts";
import { FILE_CONTENT_INDEX_LIMITS } from "@/files/search/domain/file-content";
import { getDb } from "@/lib/db";
import { projectFileContents } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { drainOutbox } from "tests/support/drain-outbox";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createFilesTestHarness,
  rejectionOf,
} from "../../project-file/integration/project-file-test-support";
import { createRunOutputsSeeder } from "../../run-outputs/integration/run-outputs-test-support";

/**
 * Far ahead of real time, so another test's context draining every due
 * message (with its own object store) never claims these.
 */
const NOW = new Date("2033-06-01T12:00:00.000Z");

describe("content search over project files", () => {
  const harness = createFilesTestHarness(fixedTimeProvider(NOW));
  const { appContext } = harness;
  const deps = {
    ...harness.deps,
    filesSearchRepo: appContext.filesSearchRepo,
  };

  type Project = Awaited<ReturnType<typeof harness.newProject>>;

  const search = (
    project: { projectId: UuidV7; actor: FilesActor },
    input: Omit<SearchProjectFilesInput, "projectId">,
  ) =>
    searchProjectFiles(
      project.actor,
      { ...input, projectId: project.projectId },
      deps,
    );

  const index = async (project: Project) => {
    const drained = await drainOutbox(appContext, {
      projectId: project.projectId,
    });
    expect(drained.failed).toBe(0);
    expect(drained.retrying).toBe(0);
  };

  const indexed = async (fileId: string) =>
    (
      await getDb()
        .select()
        .from(projectFileContents)
        .where(eq(projectFileContents.fileId, parseUuidV7(fileId)))
    )[0] ?? null;

  const hitsOf = async (project: Project, q: string) =>
    (await search(project, { q, scope: "files" })).items.map((hit) => [
      hit.path,
      hit.match,
    ]);

  concurrentTest(
    "indexes a written text file after commit and finds it with a snippet",
    async () => {
      const project = await harness.newProject("content-write");
      const file = await harness.writeFile(
        project,
        "/reports/q4.md",
        "# Q4\n\nThe quarterly revenue grew by 12% over the year.",
      );
      expect(await indexed(file.id)).toBeNull();

      await index(project);

      expect(await indexed(file.id)).toMatchObject({ revision: 1 });
      expect(await hitsOf(project, "Quarterly REV")).toEqual([
        [
          "/reports/q4.md",
          {
            in: "content",
            snippet: "Q4 The quarterly revenue grew by 12% over the year",
          },
        ],
      ]);
      expect(await hitsOf(project, "quarterly losses")).toEqual([]);
    },
  );

  concurrentTest(
    "reindexes on overwrite and ignores a late request for an old revision",
    async () => {
      const project = await harness.newProject("content-overwrite");
      const file = await harness.writeFile(project, "/notes.txt", "alpha");
      await index(project);
      await harness.writeFile(project, "/notes.txt", "bravo");
      expect(await hitsOf(project, "alpha")).toEqual([]);
      await index(project);

      expect(await indexed(file.id)).toMatchObject({
        revision: 2,
        content: "bravo",
      });
      expect((await hitsOf(project, "bravo")).map(([path]) => path)).toEqual([
        "/notes.txt",
      ]);
      expect(
        await indexFileContent(
          {
            projectId: project.projectId,
            fileId: parseUuidV7(file.id),
            revision: 1,
          },
          { ...appContext, objectStore: harness.objectStore },
        ),
      ).toEqual({ outcome: "skipped" });
      expect(await indexed(file.id)).toMatchObject({ revision: 2 });
    },
  );

  concurrentTest(
    "a moved file is found at its new path; a deleted one is gone",
    async () => {
      const project = await harness.newProject("content-move");
      const file = await harness.writeFile(
        project,
        "/drafts/plan.txt",
        "launch checklist",
      );
      await index(project);

      await moveProjectFiles(
        project.actor,
        {
          projectId: project.projectId,
          from: "/drafts",
          to: "/final",
        },
        deps,
      );
      expect((await hitsOf(project, "checklist")).map(([p]) => p)).toEqual([
        "/final/plan.txt",
      ]);

      await deleteProjectFiles(
        project.actor,
        { projectId: project.projectId, paths: ["/final/plan.txt"] },
        deps,
      );
      expect(await indexed(file.id)).toBeNull();
      expect(await hitsOf(project, "checklist")).toEqual([]);
    },
  );

  concurrentTest(
    "skips binary and oversize files, and clears a file that stops being text",
    async () => {
      const project = await harness.newProject("content-skip", "unlimited");
      const binary = await harness.writeFile(
        project,
        "/blob.bin",
        "needle in binary",
        { contentType: "application/octet-stream" },
      );
      const big = await harness.writeFile(
        project,
        "/big.txt",
        `needle ${"x".repeat(FILE_CONTENT_INDEX_LIMITS.maxFileSizeBytes)}`,
      );
      const nul = await harness.writeFile(
        project,
        "/nul.txt",
        "needle\u0000here",
      );
      const turned = await harness.writeFile(
        project,
        "/turned.txt",
        "needle text",
      );
      await index(project);
      expect(await indexed(turned.id)).not.toBeNull();

      await harness.writeFile(project, "/turned.txt", "png bytes", {
        contentType: "image/png",
      });

      for (const id of [binary.id, big.id, nul.id, turned.id]) {
        expect(await indexed(id)).toBeNull();
      }
      await index(project);
      expect(await hitsOf(project, "needle")).toEqual([]);
    },
  );

  concurrentTest(
    "lists path matches first, then content matches not found by path, then runs, paging across them",
    async () => {
      const project = await harness.newProject("content-order");
      await harness.writeFile(project, "/budget/a.txt", "nothing here");
      await harness.writeFile(project, "/budget/b.txt", "budget again");
      await harness.writeFile(project, "/x/one.txt", "the budget for 2027");
      await harness.writeFile(project, "/x/two.csv", "item,budget\nfood,10");
      await index(project);
      const seed = createRunOutputsSeeder(project.projectId);
      const run = await seed.taskRun({ name: "Ad hoc", startedAt: NOW });
      await seed.artifact(run.taskRunId, "budget.md", NOW);

      const all = await search(project, { q: "budget" });
      expect(
        all.items.map((hit) => [hit.area, hit.path, hit.match.in]),
      ).toEqual([
        ["files", "/budget/a.txt", "path"],
        ["files", "/budget/b.txt", "path"],
        ["files", "/x/one.txt", "content"],
        ["files", "/x/two.csv", "content"],
        ["runs", "/budget.md", "path"],
      ]);

      const pages: string[][] = [];
      let after = undefined as SearchProjectFilesInput["after"];
      do {
        const page = await search(project, { q: "budget", limit: 2, after });
        pages.push(page.items.map((hit) => hit.path));
        after = page.nextAfter ?? undefined;
      } while (after);
      expect(pages).toEqual([
        ["/budget/a.txt", "/budget/b.txt"],
        ["/x/one.txt", "/x/two.csv"],
        ["/budget.md"],
      ]);

      expect(
        (await search(project, { q: "budget", scope: "runs" })).items.map(
          (hit) => hit.path,
        ),
      ).toEqual(["/budget.md"]);
    },
  );

  concurrentTest("content hits need files:read", async () => {
    const project = await harness.newProject("content-access");
    await harness.writeFile(project, "/secret.txt", "classified plans");
    await index(project);
    const stranger = await createTestUserAndSession({
      email: `content-stranger-${crypto.randomUUID()}@example.com`,
    });

    expect(
      await rejectionOf(
        search(
          {
            projectId: project.projectId,
            actor: {
              kind: "user",
              userAuthz: appContext.createUserAuthorizationService(
                parseUuidV7(stranger.userId),
              ),
            },
          },
          { q: "classified" },
        ),
      ),
    ).toMatchObject({ code: "PROJECT_FORBIDDEN" });
  });
});
