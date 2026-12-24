/**
 * The worker reports the runtime as ready once per launch, when the local
 * session is marked running. The report is best effort: one retry, then a
 * logged warning; it never fails the run.
 */
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "bun:test";
import { reportRuntimeReady } from "../../../../src/work/task-run/application/report-runtime-ready";
import {
  createRecordingOrchestrator,
  createRoutingDeps,
  createWorkerClient,
  runClaim,
  taskRunId,
} from "./helpers/claimed-task-fixtures";

const claim = { task: { id: taskRunId }, claimToken: "claim-token" };

function createLogger() {
  return { debug: vi.fn(), log: vi.fn(), error: vi.fn() };
}

describe("reportRuntimeReady", () => {
  test("reports once when the first call succeeds", async () => {
    const markTaskRunRuntimeReady = vi.fn(() => Promise.resolve({}));
    const logger = createLogger();

    await reportRuntimeReady({
      client: { markTaskRunRuntimeReady },
      claim,
      logger,
    });

    expect(markTaskRunRuntimeReady).toHaveBeenCalledTimes(1);
    expect(markTaskRunRuntimeReady).toHaveBeenCalledWith({
      taskRunId,
      claimToken: "claim-token",
    });
    expect(logger.log).not.toHaveBeenCalled();
  });

  test("retries once after a failure", async () => {
    const markTaskRunRuntimeReady = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("blip"))
      .mockResolvedValueOnce({});
    const logger = createLogger();

    await reportRuntimeReady({
      client: { markTaskRunRuntimeReady },
      claim,
      logger,
    });

    expect(markTaskRunRuntimeReady).toHaveBeenCalledTimes(2);
    expect(logger.log).not.toHaveBeenCalled();
  });

  test("logs a rejected call instead of throwing", async () => {
    const problem = new Error("API down");
    const markTaskRunRuntimeReady = vi.fn(() => Promise.reject(problem));
    const logger = createLogger();

    const report = reportRuntimeReady({
      client: { markTaskRunRuntimeReady },
      claim,
      logger,
    });
    expect(await report.then(() => "resolved")).toBe("resolved");

    expect(markTaskRunRuntimeReady).toHaveBeenCalledTimes(2);
    expect(logger.log).toHaveBeenCalledWith(
      "step",
      expect.stringContaining("Could not report the runtime as ready"),
      { taskRunId, error: problem },
    );
  });
});

describe("startProcessClaimedTaskRun runtime-ready report", () => {
  async function setup(markTaskRunRuntimeReady: () => Promise<unknown>) {
    const workspacePath = await mkdtemp(
      path.join(os.tmpdir(), "scarn-runtime-ready-"),
    );
    const { launch } = createRecordingOrchestrator(workspacePath);
    const workerClient = { ...createWorkerClient(), markTaskRunRuntimeReady };
    const logger = createLogger();
    const deps = {
      ...createRoutingDeps({ workerClient, workspaceOrchestrator: { launch } }),
      logger,
    };
    return { deps, logger };
  }

  test("reports the runtime as ready once per launch", async () => {
    const markTaskRunRuntimeReady = vi.fn(() => Promise.resolve({}));
    const { deps } = await setup(markTaskRunRuntimeReady);

    await runClaim(deps);

    expect(markTaskRunRuntimeReady).toHaveBeenCalledTimes(1);
    expect(markTaskRunRuntimeReady).toHaveBeenCalledWith({
      taskRunId,
      claimToken: "claim-token",
    });
  });

  test("a rejected report does not fail the run", async () => {
    const markTaskRunRuntimeReady = vi.fn(() =>
      Promise.reject(new Error("API down")),
    );
    const { deps, logger } = await setup(markTaskRunRuntimeReady);

    const started = await runClaim(deps);
    await new Promise((resolve) => setImmediate(resolve));

    expect(started.taskRunId).toBe(taskRunId);
    expect(markTaskRunRuntimeReady).toHaveBeenCalledTimes(2);
    expect(logger.log).toHaveBeenCalledWith(
      "step",
      expect.stringContaining("Could not report the runtime as ready"),
      expect.objectContaining({ taskRunId }),
    );
  });
});
