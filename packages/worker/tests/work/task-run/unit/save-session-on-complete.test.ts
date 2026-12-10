import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "bun:test";
import { parseUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import { completeTaskWithSummary } from "../../../../src/work/task-run/application/process-project-work-turn-end";
import { saveSessionOnComplete } from "../../../../src/work/task-run/application/save-agent-session";
import type {
  ExportedAgentSession,
  ProcessProjectWorkDeps,
  StartedClaimedTask,
} from "../../../../src/work/task-run/contracts/process-project-work-types";

const TASK_RUN_ID = parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe004");
const OBJECT_KEY = `tasks/${TASK_RUN_ID}/session.json`;
const SERVER = {
  baseUrl: "http://127.0.0.1:4096",
  password: "pw",
  workspaceFolder: "/workspaces/repo",
};
const EXPORTED: ExportedAgentSession = {
  info: { id: "ses_1", location: { directory: "/workspaces/repo" } },
  messages: [],
};

async function setup(savesSession: boolean | undefined) {
  const workspacePath = await mkdtemp(path.join(tmpdir(), "saves-session-"));
  const completeTaskRun = vi.fn(() => Promise.resolve());
  const createSessionUploadUrl = vi.fn(() =>
    Promise.resolve({
      uploadUrl: "https://objects.local/put",
      objectKey: OBJECT_KEY,
      expiresInSeconds: 900,
    }),
  );
  const exportSession = vi.fn(() => Promise.resolve(EXPORTED));
  const deps = {
    workerClient: { completeTaskRun, createSessionUploadUrl },
    agentRunner: { exportSession },
  } as unknown as ProcessProjectWorkDeps;
  const startedTask = {
    taskRunId: TASK_RUN_ID,
    claimToken: "claim-token",
    savesSession,
    environment: {
      workspacePath,
      workBranch: null,
      createdFromBranch: null,
    },
  } as unknown as StartedClaimedTask;
  const fetchImpl = vi.fn(() =>
    Promise.resolve(new Response("", { status: 200 })),
  );
  const save = () =>
    saveSessionOnComplete({
      deps,
      startedTask,
      server: SERVER,
      agentSessionId: "ses_1",
      mask: (text) => text,
      logger: { debug: vi.fn(), log: vi.fn(), error: vi.fn() },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
  return { deps, startedTask, save, completeTaskRun, exportSession };
}

describe("saving the agent session when a Task completes", () => {
  test("a Task that keeps its session reports the saved key and size", async () => {
    const harness = await setup(true);

    await completeTaskWithSummary({
      deps: harness.deps,
      startedTask: harness.startedTask,
      summary: "Done.",
      onBeforeComplete: () => Promise.resolve(undefined),
      saveSession: harness.save,
    });

    expect(harness.exportSession).toHaveBeenCalledTimes(1);
    expect(harness.completeTaskRun).toHaveBeenCalledWith(
      expect.objectContaining({
        resultJson: { summary: "Done." },
        sessionObjectKey: OBJECT_KEY,
        sessionSizeBytes: expect.any(Number) as number,
      }),
    );
  });

  test("a Task that doesn't keep its session saves nothing", async () => {
    const harness = await setup(undefined);

    await completeTaskWithSummary({
      deps: harness.deps,
      startedTask: harness.startedTask,
      summary: "Done.",
      onBeforeComplete: () => Promise.resolve(undefined),
      saveSession: harness.save,
    });

    expect(harness.exportSession).not.toHaveBeenCalled();
    const [completion] = harness.completeTaskRun.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(completion).not.toHaveProperty("sessionObjectKey");
  });
});
