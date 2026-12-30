/**
 * Coverage for a code step that uses only store features (ADR 0036) in
 * `startProcessClaimedTaskRun`: with a `Features.store` grant and no `connectors`
 * or work-item grant, the run still opens a step bridge, and the step's
 * `/store/apply` call reaches the API through it with the run's claim token,
 * which never reaches the runner.
 *
 * Uses the real `openMcpBridgeSession` on loopback, a fake store API on the
 * worker client and a fake `runCodeStepCommand` standing in for the step.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "bun:test";
import {
  STEP_BRIDGE_STORE_APPLY_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
} from "@scarn/sdk/contracts/step-bridge";
import { startProcessClaimedTaskRun } from "../../../../src/work/task-run/application/process-claimed-task-run";
import type { RunCodeStepCommand } from "../../../../src/work/task-run/application/execute-code-step";
import {
  openMcpBridgeSession,
  type OpenMcpBridgeSessionInput,
} from "../../../../src/runtime/mcp-bridge/infra";
import type { TaskRunStoreApi } from "../../../../src/work/task-run/contracts/process-project-work-types";
import {
  projectId,
  requestedByUserId,
  taskRunId,
} from "./helpers/claimed-task-fixtures";
import { buildCodeStepDeps } from "./helpers/code-step-deps";

const CLAIM_TOKEN = "claim-token-value";

describe("startProcessClaimedTaskRun code step with only store features", () => {
  let workspacePath: string | undefined;

  afterEach(async () => {
    if (workspacePath) {
      await rm(workspacePath, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  test("opens a bridge and reaches the store API with the claim token, which never enters the runner", async () => {
    workspacePath = await mkdtemp(
      path.join(os.tmpdir(), "scarn-code-step-store-"),
    );
    const store = {
      getTaskRunStoreEntry: vi.fn(),
      listTaskRunStoreEntries: vi.fn(),
      applyTaskRunStoreWrites: vi.fn<
        TaskRunStoreApi["applyTaskRunStoreWrites"]
      >(() =>
        Promise.resolve({
          status: 200,
          body: {
            written: [],
            deleted: ["k"],
            delta: { entries: 0, bytes: 0 },
          },
        }),
      ),
    } satisfies TaskRunStoreApi;
    const responses: { status: number; body: unknown }[] = [];
    const runCodeStepCommand = vi.fn<RunCodeStepCommand>(async (command) => {
      const env = command.env ?? {};
      const bridgeUrl = String(env[STEP_BRIDGE_URL_ENV]).replace(
        "host.docker.internal",
        "127.0.0.1",
      );
      const response = await fetch(
        `${bridgeUrl}${STEP_BRIDGE_STORE_APPLY_PATH}`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${String(env[STEP_BRIDGE_TOKEN_ENV])}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ namespace: "cache", delete: { k: {} } }),
        },
      );
      responses.push({
        status: response.status,
        body: (await response.json()) as unknown,
      });
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    const opened: OpenMcpBridgeSessionInput[] = [];
    const { deps, tracker } = buildCodeStepDeps({
      workspacePath,
      entrypointJson: { sourceFile: "steps/cache.ts" },
      runCodeStepCommand,
      grants: [{ resource: "store", action: "write", namespace: "cache" }],
      store,
      openMcpBridgeSession: (openInput) => {
        opened.push(openInput);
        return openMcpBridgeSession({ ...openInput, bindAddress: "127.0.0.1" });
      },
    });
    deps.logger = { debug: vi.fn(), log: vi.fn(), error: vi.fn() };

    await startProcessClaimedTaskRun(
      {
        projectId,
        requestedByUserId,
        claim: { task: { id: taskRunId }, claimToken: CLAIM_TOKEN },
        leaseDurationSeconds: 30,
      },
      deps,
      deps.workerClient,
      tracker,
      {
        registerSecretValues: vi.fn(),
        attachOpencodeTail: vi.fn(),
        attachConversationStream: vi.fn(),
        shipDevcontainerLogLine: vi.fn(),
        shipCodeStepOutputLine: vi.fn(),
      },
    );

    expect(opened).toHaveLength(1);
    expect(opened[0]?.workItems).toBeUndefined();
    expect(responses).toEqual([
      {
        status: 200,
        body: { written: [], deleted: ["k"], delta: { entries: 0, bytes: 0 } },
      },
    ]);
    expect(store.applyTaskRunStoreWrites).toHaveBeenCalledWith({
      taskRunId,
      claimToken: CLAIM_TOKEN,
      namespace: "cache",
      delete: { k: {} },
    });
    expect(JSON.stringify(runCodeStepCommand.mock.calls)).not.toContain(
      CLAIM_TOKEN,
    );
  });
});
