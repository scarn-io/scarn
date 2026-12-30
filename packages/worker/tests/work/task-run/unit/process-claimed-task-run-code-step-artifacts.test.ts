/**
 * A code step whose function fails: the files it left in its artifacts folder
 * are saved before the workspace is cleaned up, and its error stays the run's.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";
import { startProcessClaimedTaskRun } from "../../../../src/work/task-run/application/process-claimed-task-run";
import type { ProcessProjectWorkDeps } from "../../../../src/work/task-run/contracts/process-project-work-types";
import { RunRegistry } from "../../../../src/work/task-run/application/run-registry";
import {
  projectId,
  requestedByUserId,
  taskRunId,
} from "./helpers/claimed-task-fixtures";
import { buildCodeStepDeps } from "./helpers/code-step-deps";

type SaveArtifact = ProcessProjectWorkDeps["artifactStore"]["saveArtifact"];

let workspacePath: string;

beforeEach(async () => {
  workspacePath = await mkdtemp(
    path.join(os.tmpdir(), "scarn-code-step-artifacts-"),
  );
});

afterEach(async () => {
  await rm(workspacePath, { recursive: true, force: true });
});

/** Runs a claimed code step that writes `commands.log`, then exits with 1. */
async function runFailingStep(
  saveArtifact: SaveArtifact,
  beforeExit: (runs: RunRegistry) => void = () => undefined,
) {
  const runs = new RunRegistry();
  const { deps, tracker, launch } = buildCodeStepDeps({
    workspacePath,
    entrypointJson: { sourceFile: "steps/ci.ts" },
    runCodeStepCommand: async () => {
      await writeFile(
        path.join(workspacePath, ".scarn", "step-artifacts", "commands.log"),
        "last words\n",
      );
      beforeExit(runs);
      return { exitCode: 1, stdout: "", stderr: "the command failed" };
    },
  });
  deps.artifactStore.saveArtifact = saveArtifact;
  const job = runs.start({ taskRunId, projectId }, async (run) => {
    await startProcessClaimedTaskRun(
      {
        projectId,
        requestedByUserId,
        claim: { task: { id: taskRunId }, claimToken: "claim-token" },
        leaseDurationSeconds: 30,
        run,
      },
      deps,
      deps.workerClient,
      tracker,
    );
  });
  const [outcome] = await Promise.allSettled([job]);
  expect(launch).toHaveBeenCalledTimes(1);
  return outcome.status === "rejected" ? String(outcome.reason) : "no failure";
}

test("a failed code step's files are saved, and its error is kept", async () => {
  const saveArtifact = vi.fn<SaveArtifact>(() =>
    Promise.resolve({ storeRef: "store-ref", sizeBytes: 11 }),
  );

  const failure = await runFailingStep(saveArtifact);

  expect(failure).toContain("the command failed");
  expect(saveArtifact).toHaveBeenCalledTimes(1);
  expect(saveArtifact).toHaveBeenCalledWith(
    expect.objectContaining({
      taskRunId,
      claimToken: "claim-token",
      relativeStorePath: "commands.log",
    }),
  );
});

test("a failed upload doesn't replace the step's error", async () => {
  const failure = await runFailingStep(
    vi.fn<SaveArtifact>(() => Promise.reject(new Error("storage is down"))),
  );

  expect(failure).toContain("the command failed");
  expect(failure).not.toContain("storage is down");
});

test("a cancelled code step saves nothing", async () => {
  const saveArtifact = vi.fn<SaveArtifact>();

  await runFailingStep(saveArtifact, (runs) => {
    runs.abort(taskRunId, "cancelled");
  });

  expect(saveArtifact).not.toHaveBeenCalled();
});
