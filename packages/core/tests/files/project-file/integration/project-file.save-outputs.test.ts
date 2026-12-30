import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectFiles, taskRuns } from "@/lib/db/schema";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { Grant } from "@/tasks/task/contracts/grants";
import { createRunOutputsSeeder } from "tests/files/run-outputs/integration/run-outputs-test-support";
import {
  CODE_STEP_NOW as NOW,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createFilesTestHarness } from "./project-file-test-support";

type Rule = { from: string; to: string };

/**
 * `Features.files.saveOutputs`: when a run completes `succeeded`, the
 * completion copies its outputs matching each rule into project Files; when
 * that fails, the run fails with `Scarn.FilesSaveFailed`.
 */
describe("project files: a step saves its outputs on success", () => {
  const files = createFilesTestHarness(fixedTimeProvider(NOW));
  const { appContext, apiClient, objectStore } = files;

  const writeGrant = (path: string, overwrite?: boolean): Grant => ({
    resource: "files",
    action: "write",
    path,
    ...(overwrite === undefined ? {} : { overwrite }),
  });

  const seedStep = async (
    projectId: UuidV7,
    kind: "code" | "agent",
    grants: Grant[],
    saveOutputs: Rule[],
  ): Promise<UuidV7> => {
    const step = await appContext.stepDefinitionRepo.create(
      StepDefinitionEntity.create({
        projectId,
        key: `report-${crypto.randomUUID().slice(0, 8)}`,
        name: "Weekly report",
        prompt: kind === "code" ? null : "Write the report.",
        version: 1,
        kind: kind === "code" ? "code" : "user_defined",
        entrypointJson:
          kind === "code" ? { sourceFile: ".scarn/report.ts" } : null,
        inputSchemaJson: { type: "object" },
        resultSchemaJson: { type: "object" },
        taskExecutionConfigId: null,
        grants,
        saveOutputs,
        status: "active",
      }),
    );
    return step.id;
  };

  /**
   * A project, a running run of a step with `rules` and `grants`, and the
   * run's recorded outputs at `outputs` (each object holding its path).
   */
  const runWithOutputs = async (
    label: string,
    options: {
      grants: Grant[];
      rules: Rule[];
      outputs: string[];
      kind?: "code" | "agent";
    },
  ) => {
    const project = await files.newProject(label);
    const kind = options.kind ?? "code";
    const stepDefinitionId = await seedStep(
      project.projectId,
      kind,
      options.grants,
      options.rules,
    );
    const claim = await startClaimedScheduledRun(appContext, {
      projectId: project.projectId,
      claimedByUserId: project.ownerUserId,
      grants: options.grants,
      kind,
      stepDefinitionId,
    });
    const taskRunId = claim.task.id as UuidV7;
    const seeder = createRunOutputsSeeder(project.projectId);
    for (const path of options.outputs) {
      await seeder.artifact(taskRunId, path, NOW);
      await objectStore.putObject({
        key: `artifacts/${project.projectId}/${taskRunId}/${path}`,
        body: `contents of ${path}`,
      });
    }
    const complete = async () =>
      await unwrapAsync(
        apiClient.api["task-runs"]({ taskRunId }).completions.post(
          {
            claimToken: claim.claimToken,
            status: "succeeded",
            resultJson: { done: true },
            errorJson: null,
          },
          { headers: project.authHeaders },
        ),
      );
    return { project, taskRunId, complete };
  };

  const filesOf = async (projectId: UuidV7) =>
    (
      await getDb()
        .select({
          path: projectFiles.path,
          objectKey: projectFiles.objectKey,
          updatedByTaskRunId: projectFiles.updatedByTaskRunId,
          updatedByUserId: projectFiles.updatedByUserId,
        })
        .from(projectFiles)
        .where(eq(projectFiles.projectId, projectId))
    ).sort((a, b) => (a.path < b.path ? -1 : 1));

  const contentsOf = async (projectId: UuidV7, path: string) => {
    const [file] = await getDb()
      .select({ objectKey: projectFiles.objectKey })
      .from(projectFiles)
      .where(
        and(eq(projectFiles.projectId, projectId), eq(projectFiles.path, path)),
      );
    return file ? await files.readObject(file.objectKey) : null;
  };

  concurrentTest(
    "copies matching outputs under the folder, keeping their paths below the glob's fixed prefix",
    async () => {
      const { project, taskRunId, complete } = await runWithOutputs("copy", {
        grants: [writeGrant("/reports")],
        rules: [{ from: "report/**", to: "/reports/weekly" }],
        outputs: ["report/index.html", "report/assets/app.css", "notes.txt"],
      });

      const completed = await complete();

      expect(completed.status).toBe("succeeded");
      expect(await filesOf(project.projectId)).toEqual([
        {
          path: "/reports/weekly/assets/app.css",
          objectKey: expect.any(String) as never,
          updatedByTaskRunId: taskRunId,
          updatedByUserId: project.ownerUserId,
        },
        {
          path: "/reports/weekly/index.html",
          objectKey: expect.any(String) as never,
          updatedByTaskRunId: taskRunId,
          updatedByUserId: project.ownerUserId,
        },
      ]);
      expect(
        await contentsOf(project.projectId, "/reports/weekly/index.html"),
      ).toBe("contents of report/index.html");
    },
  );

  concurrentTest("an agent step's outputs are saved the same way", async () => {
    const { project, complete } = await runWithOutputs("agent", {
      kind: "agent",
      grants: [writeGrant("/")],
      rules: [{ from: "*.md", to: "/notes" }],
      outputs: ["summary.md", "deep/other.md"],
    });

    expect((await complete()).status).toBe("succeeded");
    expect((await filesOf(project.projectId)).map((file) => file.path)).toEqual(
      ["/notes/summary.md"],
    );
  });

  concurrentTest("no matching output saves nothing and succeeds", async () => {
    const { project, complete } = await runWithOutputs("none", {
      grants: [writeGrant("/reports")],
      rules: [{ from: "report/**", to: "/reports" }],
      outputs: ["other.txt"],
    });

    expect((await complete()).status).toBe("succeeded");
    expect(await filesOf(project.projectId)).toEqual([]);
  });

  concurrentTest(
    "replaces an existing file when the grant has overwrite",
    async () => {
      const { project, complete } = await runWithOutputs("overwrite", {
        grants: [writeGrant("/reports", true)],
        rules: [{ from: "report/**", to: "/reports" }],
        outputs: ["report/latest.html"],
      });
      await files.writeFile(project, "/reports/latest.html", "last week");

      expect((await complete()).status).toBe("succeeded");
      expect(await contentsOf(project.projectId, "/reports/latest.html")).toBe(
        "contents of report/latest.html",
      );
    },
  );

  concurrentTest(
    "fails the run with Scarn.FilesSaveFailed when a file exists and the grant can't overwrite, saving nothing",
    async () => {
      const { project, taskRunId, complete } = await runWithOutputs("exists", {
        grants: [writeGrant("/reports")],
        rules: [{ from: "report/**", to: "/reports" }],
        outputs: ["report/a.html", "report/latest.html"],
      });
      await files.writeFile(project, "/reports/latest.html", "last week");

      const completed = await complete();

      expect(completed.status).toBe("failed");
      const [run] = await getDb()
        .select({ errorJson: taskRuns.errorJson })
        .from(taskRuns)
        .where(eq(taskRuns.id, taskRunId));
      expect(run?.errorJson).toMatchObject({
        name: "Scarn.FilesSaveFailed",
        cause: {
          code: "FILES_SAVE_FAILED",
          errorCode: "FILES_ALREADY_EXISTS",
        },
      });
      expect(
        (await filesOf(project.projectId)).map((file) => file.path),
      ).toEqual(["/reports/latest.html"]);
      expect(await contentsOf(project.projectId, "/reports/latest.html")).toBe(
        "last week",
      );
    },
  );

  concurrentTest("a failed run saves nothing", async () => {
    const { project, taskRunId } = await runWithOutputs("failed", {
      grants: [writeGrant("/reports")],
      rules: [{ from: "**", to: "/reports" }],
      outputs: ["a.txt"],
    });
    const [run] = await getDb()
      .select({ claimToken: taskRuns.claimToken })
      .from(taskRuns)
      .where(eq(taskRuns.id, taskRunId));

    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).completions.post(
        {
          claimToken: run?.claimToken ?? "",
          status: "failed",
          resultJson: null,
          errorJson: { message: "The step threw" },
        },
        { headers: project.authHeaders },
      ),
    );

    expect(await filesOf(project.projectId)).toEqual([]);
  });
});
