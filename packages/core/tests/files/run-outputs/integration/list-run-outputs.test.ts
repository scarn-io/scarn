import { describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { listRunOutputs } from "@/files/run-outputs/application/list-run-outputs";
import type { ListRunOutputsInput } from "@/files/run-outputs/contracts/run-outputs-contracts";
import type { FilesActor } from "@/files/project-file/domain/files-actor";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createFilesTestHarness,
  rejectionOf,
} from "../../project-file/integration/project-file-test-support";
import { createRunOutputsSeeder } from "./run-outputs-test-support";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const at = (iso: string) => new Date(iso);

describe("listing run outputs", () => {
  const harness = createFilesTestHarness(fixedTimeProvider(NOW));
  const deps = {
    ...harness.deps,
    runOutputsRepo: harness.appContext.runOutputsRepo,
  };

  const lister =
    (project: { projectId: string; actor: FilesActor }) =>
    (input: Omit<ListRunOutputsInput, "projectId"> = {}) =>
      listRunOutputs(
        project.actor,
        { ...input, projectId: project.projectId },
        deps,
      );

  concurrentTest(
    "each level's last modified is its newest output, and outputs folder by path",
    async () => {
      const project = await harness.newProject("runs-levels");
      const seed = createRunOutputsSeeder(project.projectId);
      const graph = await seed.pipeline("Weekly report");
      const runId = await seed.pipelineRun(graph, at("2026-12-18T09:05:00Z"));
      const build = await seed.taskRun({
        visit: { pipelineRunId: runId, nodeKey: "build" },
      });
      const publish = await seed.taskRun({
        visit: { pipelineRunId: runId, nodeKey: "publish" },
      });
      await seed.artifact(
        build.taskRunId,
        "reports/q4/summary.md",
        at("2026-12-18T09:10:00Z"),
      );
      await seed.artifact(
        build.taskRunId,
        "reports/chart.png",
        at("2026-12-18T09:20:00Z"),
      );
      await seed.artifact(
        build.taskRunId,
        "log.txt",
        at("2026-12-18T09:06:00Z"),
      );
      await seed.artifact(
        publish.taskRunId,
        "post.html",
        at("2026-12-18T09:30:00Z"),
      );
      const list = lister(project);

      expect((await list()).items).toEqual([
        {
          type: "pipeline",
          name: "Weekly report",
          key: graph.key,
          pipelineGraphId: graph.pipelineGraphId,
          updatedAt: "2026-12-18T09:30:00.000Z",
          outputCount: 4,
        },
      ]);

      const runs = await list({ pipelineGraphId: graph.pipelineGraphId });
      expect(runs.items).toEqual([
        {
          type: "pipelineRun",
          name: `2026-12-18 09:05 · ${runId.slice(-4)}`,
          pipelineRunId: runId,
          startedAt: "2026-12-18T09:05:00.000Z",
          shortId: runId.slice(-4),
          updatedAt: "2026-12-18T09:30:00.000Z",
          outputCount: 4,
        },
      ]);

      const steps = await list({
        pipelineGraphId: graph.pipelineGraphId,
        pipelineRunId: runId,
      });
      expect(steps.items).toEqual([
        {
          type: "step",
          name: "build",
          nodeKey: "build",
          updatedAt: "2026-12-18T09:20:00.000Z",
          outputCount: 3,
        },
        {
          type: "step",
          name: "publish",
          nodeKey: "publish",
          updatedAt: "2026-12-18T09:30:00.000Z",
          outputCount: 1,
        },
      ]);

      const step = {
        pipelineGraphId: graph.pipelineGraphId,
        pipelineRunId: runId,
        nodeKey: "build",
      };
      const top = await list(step);
      expect(
        top.items.map((item) => [item.type, item.name, item.updatedAt]),
      ).toEqual([
        ["folder", "reports", "2026-12-18T09:20:00.000Z"],
        ["output", "log.txt", "2026-12-18T09:06:00.000Z"],
      ]);
      expect(top.items[0]).toMatchObject({ path: "/reports", outputCount: 2 });

      const reports = await list({ ...step, folder: "/reports" });
      expect(reports.items.map((item) => item.name)).toEqual([
        "q4",
        "chart.png",
      ]);
      expect(reports.items[1]).toMatchObject({
        type: "output",
        path: "/reports/chart.png",
        relativeStorePath: "reports/chart.png",
        taskRunId: build.taskRunId,
        sizeBytes: 10,
        expired: false,
        expiresAt: "2027-01-17T09:20:00.000Z",
        bundle: null,
      });
    },
  );

  concurrentTest(
    "expired outputs are listed and count; deleted ones are left out",
    async () => {
      const project = await harness.newProject("runs-expired");
      const seed = createRunOutputsSeeder(project.projectId);
      const graph = await seed.pipeline("Nightly");
      const runId = await seed.pipelineRun(graph, at("2026-11-01T00:00:00Z"));
      const step = await seed.taskRun({
        visit: { pipelineRunId: runId, nodeKey: "scan" },
      });
      const bundleId = await seed.bundle(step.taskRunId, "site");
      await seed.artifact(
        step.taskRunId,
        "old.txt",
        at("2026-11-01T00:01:00Z"),
        {
          expired: true,
        },
      );
      await seed.artifact(
        step.taskRunId,
        "aging.txt",
        at("2026-11-10T00:00:00Z"),
      );
      await seed.artifact(
        step.taskRunId,
        "site/index.html",
        at("2026-11-01T00:02:00Z"),
        { bundleId },
      );
      await seed.artifact(
        step.taskRunId,
        "gone.txt",
        at("2026-12-01T00:00:00Z"),
        { deleted: true },
      );
      const list = lister(project);

      expect((await list()).items).toMatchObject([
        {
          name: "Nightly",
          updatedAt: "2026-11-10T00:00:00.000Z",
          outputCount: 3,
        },
      ]);
      const outputs = await list({
        pipelineGraphId: graph.pipelineGraphId,
        pipelineRunId: runId,
        nodeKey: "scan",
      });
      expect(
        outputs.items.map((item) =>
          item.type === "output"
            ? [item.name, item.expired, item.sizeBytes]
            : [item.name],
        ),
      ).toEqual([["site"], ["aging.txt", true, 10], ["old.txt", true, null]]);
      const site = await list({
        pipelineGraphId: graph.pipelineGraphId,
        pipelineRunId: runId,
        nodeKey: "scan",
        folder: "/site",
      });
      expect(site.items[0]).toMatchObject({
        name: "index.html",
        bundle: { id: bundleId, name: "site" },
      });
    },
  );

  concurrentTest(
    "Task runs outside a pipeline run are under Other, by Task then run",
    async () => {
      const project = await harness.newProject("runs-other");
      const seed = createRunOutputsSeeder(project.projectId);
      const chat = await seed.taskRun({
        name: "Ask about invoices",
        startedAt: at("2026-12-19T08:00:00Z"),
      });
      const reply = await seed.taskRun({
        next: { taskId: chat.taskId, turn: 2 },
        startedAt: at("2026-12-19T09:00:00Z"),
      });
      const same = await seed.taskRun({ name: "Ask about invoices" });
      const unnamed = await seed.taskRun({ name: null });
      await seed.artifact(chat.taskRunId, "a.csv", at("2026-12-19T08:01:00Z"));
      await seed.artifact(reply.taskRunId, "b.csv", at("2026-12-19T09:01:00Z"));
      await seed.artifact(same.taskRunId, "c.csv", at("2026-12-19T07:00:00Z"));
      await seed.artifact(
        unnamed.taskRunId,
        "d.csv",
        at("2026-12-19T06:00:00Z"),
      );
      const list = lister(project);

      expect((await list()).items).toEqual([
        {
          type: "other",
          name: "Other",
          updatedAt: "2026-12-19T09:01:00.000Z",
          outputCount: 4,
        },
      ]);
      const taskItems = (await list({ pipelineGraphId: "other" })).items;
      expect(taskItems.map((item) => item.name).sort()).toEqual(
        [
          `Ask about invoices (${chat.taskId.slice(-4)})`,
          `Ask about invoices (${same.taskId.slice(-4)})`,
          "Task",
        ].sort(),
      );

      const runs = await list({
        pipelineGraphId: "other",
        taskId: chat.taskId,
        sort: "modified",
      });
      expect(runs.items).toMatchObject([
        {
          type: "taskRun",
          name: `2026-12-19 09:00 · ${reply.taskRunId.slice(-4)}`,
          taskRunId: reply.taskRunId,
          updatedAt: "2026-12-19T09:01:00.000Z",
        },
        {
          type: "taskRun",
          taskRunId: chat.taskRunId,
          updatedAt: "2026-12-19T08:01:00.000Z",
        },
      ]);
      const outputs = await list({
        pipelineGraphId: "other",
        taskId: chat.taskId,
        taskRunId: reply.taskRunId,
      });
      expect(outputs.items).toMatchObject([{ type: "output", name: "b.csv" }]);
    },
  );

  concurrentTest(
    "pipelines with the same name get their key appended",
    async () => {
      const project = await harness.newProject("runs-dupes");
      const seed = createRunOutputsSeeder(project.projectId);
      const first = await seed.pipeline("Deploy", "deploy_web");
      const second = await seed.pipeline("Deploy", "deploy_api");
      const other = await seed.pipeline("Audit", "audit");
      for (const graph of [first, second, other]) {
        const runId = await seed.pipelineRun(graph, NOW);
        const run = await seed.taskRun({
          visit: { pipelineRunId: runId, nodeKey: "go" },
        });
        await seed.artifact(run.taskRunId, "out.txt", NOW);
      }

      expect((await lister(project)()).items.map((item) => item.name)).toEqual([
        "Audit",
        "Deploy (deploy_api)",
        "Deploy (deploy_web)",
      ]);
    },
  );

  concurrentTest(
    "pages through a level by name and by last modified",
    async () => {
      const project = await harness.newProject("runs-pages");
      const seed = createRunOutputsSeeder(project.projectId);
      const graph = await seed.pipeline("Pages");
      const runs = [];
      for (const day of [10, 12, 11]) {
        const startedAt = at(`2026-12-${String(day)}T10:00:00Z`);
        const runId = await seed.pipelineRun(graph, startedAt);
        const run = await seed.taskRun({
          visit: { pipelineRunId: runId, nodeKey: "go" },
        });
        await seed.artifact(
          run.taskRunId,
          "out.txt",
          at(`2026-12-${String(day + 5)}T10:00:00Z`),
        );
        runs.push(runId);
      }
      const list = lister(project);
      const pageThrough = async (sort: "name" | "modified") => {
        const names: string[] = [];
        let after: ListRunOutputsInput["after"];
        do {
          const page = await list({
            pipelineGraphId: graph.pipelineGraphId,
            sort,
            limit: 1,
            after,
          });
          names.push(...page.items.map((item) => item.name.slice(0, 10)));
          after = page.nextAfter ?? undefined;
        } while (after);
        return names;
      };

      expect(await pageThrough("name")).toEqual([
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
      ]);
      expect(await pageThrough("modified")).toEqual([
        "2026-12-12",
        "2026-12-11",
        "2026-12-10",
      ]);
      expect(runs).toHaveLength(3);
    },
  );

  concurrentTest(
    "needs files:read and a level the ids can address",
    async () => {
      const project = await harness.newProject("runs-access");
      const stranger = await createTestUserAndSession({
        email: `runs-stranger-${crypto.randomUUID()}@example.com`,
      });
      const strangerActor: FilesActor = {
        kind: "user",
        userAuthz: harness.appContext.createUserAuthorizationService(
          parseUuidV7(stranger.userId),
        ),
      };

      expect(
        await rejectionOf(
          lister({ projectId: project.projectId, actor: strangerActor })(),
        ),
      ).toMatchObject({ code: "PROJECT_FORBIDDEN" });
      expect(
        await rejectionOf(lister(project)({ nodeKey: "build" })),
      ).toMatchObject({ code: "VALIDATION_ERROR" });
      expect(
        await rejectionOf(
          lister(project)({ pipelineGraphId: "other", folder: "/x" }),
        ),
      ).toMatchObject({ code: "VALIDATION_ERROR" });
    },
  );
});
