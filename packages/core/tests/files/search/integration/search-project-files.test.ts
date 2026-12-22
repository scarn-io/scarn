import { describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { searchProjectFiles } from "@/files/search/application/search-project-files";
import type { SearchProjectFilesInput } from "@/files/search/contracts/files-search-contracts";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createFilesTestHarness,
  rejectionOf,
} from "../../project-file/integration/project-file-test-support";
import { createRunOutputsSeeder } from "../../run-outputs/integration/run-outputs-test-support";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const at = (iso: string) => new Date(iso);

describe("searching a project's files", () => {
  const harness = createFilesTestHarness(fixedTimeProvider(NOW));
  const deps = {
    ...harness.deps,
    filesSearchRepo: harness.appContext.filesSearchRepo,
  };

  const searcher =
    (project: { projectId: string; actor: FilesActor }) =>
    (input: Omit<SearchProjectFilesInput, "projectId">) =>
      searchProjectFiles(
        project.actor,
        { ...input, projectId: project.projectId },
        deps,
      );

  concurrentTest(
    "finds project files and run outputs by path, files first, with each output's /runs path",
    async () => {
      const project = await harness.newProject("search-both");
      await harness.writeFile(project, "/reports/Q4 Summary.md", "a");
      await harness.writeFile(project, "/notes/summary-draft.txt", "b");
      await harness.writeFile(project, "/notes/other.txt", "c");
      const seed = createRunOutputsSeeder(project.projectId);
      const graph = await seed.pipeline("Weekly report");
      const runId = await seed.pipelineRun(graph, at("2026-12-18T09:05:00Z"));
      const build = await seed.taskRun({
        visit: { pipelineRunId: runId, nodeKey: "build" },
      });
      const stepOutput = await seed.artifact(
        build.taskRunId,
        "out/summary.md",
        at("2026-12-18T09:10:00Z"),
      );
      const loose = await seed.taskRun({
        name: "Ad hoc",
        startedAt: at("2026-12-19T10:00:00Z"),
      });
      const otherOutput = await seed.artifact(
        loose.taskRunId,
        "SUMMARY.txt",
        at("2026-12-19T10:01:00Z"),
        { expired: true },
      );
      await seed.artifact(
        loose.taskRunId,
        "gone-summary.txt",
        at("2026-12-19T10:02:00Z"),
        { deleted: true },
      );
      await seed.artifact(
        loose.taskRunId,
        "log.txt",
        at("2026-12-19T10:03:00Z"),
      );
      const search = searcher(project);

      const page = await search({ q: "summary" });

      expect(
        page.items.map((hit) =>
          hit.area === "files" ? hit.path : hit.runsPath,
        ),
      ).toEqual([
        "/notes/summary-draft.txt",
        "/reports/Q4 Summary.md",
        `/runs/Other/Ad hoc/2026-12-19 10:00 · ${loose.taskRunId.slice(-4)}/SUMMARY.txt`,
        `/runs/Weekly report/2026-12-18 09:05 · ${runId.slice(-4)}/build/out/summary.md`,
      ]);
      expect(page.nextAfter).toBeNull();
      expect(page.items[0]).toMatchObject({
        area: "files",
        type: "file",
        name: "summary-draft.txt",
        revision: 1,
        match: { in: "path" },
      });
      expect(page.items[2]).toMatchObject({
        area: "runs",
        type: "output",
        artifactId: otherOutput,
        name: "SUMMARY.txt",
        path: "/SUMMARY.txt",
        expired: true,
        place: { kind: "other", taskName: "Ad hoc" },
        location: {
          pipelineGraphId: "other",
          taskId: loose.taskId,
          taskRunId: loose.taskRunId,
          folder: "/",
        },
      });
      expect(page.items[3]).toMatchObject({
        artifactId: stepOutput,
        path: "/out/summary.md",
        expired: false,
        place: {
          kind: "step",
          pipelineName: "Weekly report",
          runStartedAt: "2026-12-18T09:05:00.000Z",
          runShortId: runId.slice(-4),
          nodeKey: "build",
        },
        location: {
          pipelineGraphId: graph.pipelineGraphId,
          pipelineRunId: runId,
          nodeKey: "build",
          folder: "/out",
        },
      });

      expect(
        (await search({ q: "summary", scope: "files" })).items.map(
          (hit) => hit.area,
        ),
      ).toEqual(["files", "files"]);
      expect(
        (await search({ q: "summary", scope: "runs" })).items.map(
          (hit) => hit.area,
        ),
      ).toEqual(["runs", "runs"]);
    },
  );

  concurrentTest(
    "pages across both areas and takes % and _ literally",
    async () => {
      const project = await harness.newProject("search-pages");
      await harness.writeFile(project, "/a_1.txt", "a");
      await harness.writeFile(project, "/a_2.txt", "b");
      await harness.writeFile(project, "/ab3.txt", "c");
      const seed = createRunOutputsSeeder(project.projectId);
      const run = await seed.taskRun({ startedAt: at("2026-12-19T10:00:00Z") });
      await seed.artifact(
        run.taskRunId,
        "x/a_4.txt",
        at("2026-12-19T10:01:00Z"),
      );
      await seed.artifact(run.taskRunId, "a_5.txt", at("2026-12-19T10:02:00Z"));
      const search = searcher(project);

      const names: string[] = [];
      let after: SearchProjectFilesInput["after"];
      let pages = 0;
      do {
        const page = await search({ q: "a_", limit: 2, after });
        names.push(...page.items.map((hit) => hit.name));
        after = page.nextAfter ?? undefined;
        pages += 1;
      } while (after !== undefined && pages < 10);

      expect(names).toEqual(["a_1.txt", "a_2.txt", "a_5.txt", "a_4.txt"]);
      expect((await search({ q: "a%" })).items).toEqual([]);
    },
  );

  concurrentTest("needs files:read and a query of 2 or more", async () => {
    const project = await harness.newProject("search-access");
    const stranger = await createTestUserAndSession({
      email: `search-stranger-${crypto.randomUUID()}@example.com`,
    });
    const strangerActor: FilesActor = {
      kind: "user",
      userAuthz: harness.appContext.createUserAuthorizationService(
        parseUuidV7(stranger.userId),
      ),
    };

    expect(
      await rejectionOf(
        searcher({ projectId: project.projectId, actor: strangerActor })({
          q: "report",
        }),
      ),
    ).toMatchObject({ code: "PROJECT_FORBIDDEN" });
    const tooShort = await searcher(project)({ q: " a " }).then(
      () => "resolved",
      String,
    );
    expect(tooShort).toContain(">=2");
  });
});
