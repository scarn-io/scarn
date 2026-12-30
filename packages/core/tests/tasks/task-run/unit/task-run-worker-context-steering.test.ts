import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { TaskRunHistoryEntry } from "@/tasks/task-run/application/task-run-history-reader";
import type { LoadRunArtifacts } from "@/tasks/task-run/application/task-run-worker-context-run-artifacts";
import {
  buildSteeringPromptLines,
  loadStepSteering,
} from "@/tasks/task-run/application/task-run-worker-context-steering";
import { AgentTaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import { type TaskRunStatus } from "@/tasks/task-run/contracts/task-run-terms";
import { concurrentTest, serialTest } from "tests/utils";

const projectId = createUuidV7();
const workItemId = createUuidV7();

type RunSpec = {
  status: TaskRunStatus;
  workBranch?: string | null;
};

/** A chain of runs plus the artifact lookup steering reads from. */
const buildChain = (specs: RunSpec[]) => {
  const runs = specs.reduce<
    (RunSpec & { id: UuidV7; previousId: UuidV7 | null })[]
  >(
    (chain, spec) => [
      ...chain,
      { ...spec, id: createUuidV7(), previousId: chain.at(-1)?.id ?? null },
    ],
    [],
  );
  const tasks = runs.map((run) =>
    AgentTaskRunEntity.rehydrate({
      id: run.id,
      taskId: createUuidV7(),
      turn: 1,
      attempt: 1,
      projectId,
      workItemId,
      prompt: "Fix the export.",
      status: run.status,
      evaluatedAt: new Date("2026-10-26T09:00:00.000Z"),
      previousTaskRunId: run.previousId,
      workBranch: run.workBranch ?? null,
      resultJson: run.status === "succeeded" ? { summary: "done" } : null,
    }),
  );
  const history: TaskRunHistoryEntry[] = runs.map((run) => ({
    taskRunId: run.id,
    previousTaskRunId: run.previousId,
    status: run.status,
    createdAt: new Date("2026-10-26T09:00:00.000Z"),
  }));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const loadRunArtifacts: LoadRunArtifacts = (id) =>
    Promise.resolve(byId.get(id) ?? null);
  return { history, loadRunArtifacts };
};

type RunPlace = { turn: number; attempt: number };

const FIRST: RunPlace = { turn: 1, attempt: 1 };
const NEXT_TURN: RunPlace = { turn: 2, attempt: 1 };

const promptFor = async (
  specs: RunSpec[],
  run: RunPlace = FIRST,
  baseWorkBranch: string | null = "main",
  stepBaseBranch: string | null = null,
  steered = false,
  checksOutCommit = false,
) => {
  const chain = buildChain(specs);
  const steering = await loadStepSteering({ ...chain, run, steered });
  return {
    steering,
    history: chain.history,
    text: buildSteeringPromptLines({
      steering,
      baseWorkBranch,
      stepBaseBranch,
      checksOutCommit,
    }).join("\n"),
  };
};

describe("task worker context steering: continuing a yielded run", () => {
  serialTest(
    "a continuation of a yielded run continues from its branch with no findings",
    async () => {
      const { steering, text } = await promptFor(
        [
          { status: "yielded", workBranch: "scarn/propose-fix-1" },
          { status: "running" },
        ],
        NEXT_TURN,
      );
      expect(steering.continuedBranch).toEqual({
        from: "previous_run",
        workBranch: "scarn/propose-fix-1",
      });
      expect(steering.previousRun?.status).toBe("yielded");
      expect(text).toMatchSnapshot();
    },
  );

  concurrentTest(
    "a yielded run with no work branch falls back to the nearest succeeded run",
    async () => {
      const { steering } = await promptFor(
        [
          { status: "succeeded", workBranch: "scarn/propose-fix-1" },
          { status: "yielded", workBranch: null },
          { status: "running" },
        ],
        NEXT_TURN,
      );
      expect(steering.continuedBranch).toEqual({
        from: "earlier_run",
        workBranch: "scarn/propose-fix-1",
      });
    },
  );

  concurrentTest(
    "a retry of turn 1 that isn't a steer has no previous run",
    async () => {
      const { steering } = await promptFor(
        [
          { status: "yielded", workBranch: "scarn/propose-fix-1" },
          { status: "running" },
        ],
        { turn: 1, attempt: 2 },
      );
      expect(steering.previousRun).toBeNull();
      expect(steering.continuedBranch).toBeNull();
    },
  );

  concurrentTest(
    "a retry of turn 2 continues the turn before, not the failed attempt",
    async () => {
      const { steering, history } = await promptFor(
        [
          { status: "yielded", workBranch: "scarn/propose-fix-1" },
          { status: "failed", workBranch: "scarn/propose-fix-2" },
          { status: "running" },
        ],
        { turn: 2, attempt: 2 },
      );
      expect(steering.previousRun?.taskRunId).toBe(history[0]?.taskRunId);
      expect(steering.continuedBranch).toEqual({
        from: "previous_run",
        workBranch: "scarn/propose-fix-1",
      });
      expect(steering.currentTurnRunIds).toEqual(
        history.slice(1).map((entry) => entry.taskRunId),
      );
    },
  );

  concurrentTest(
    "a later turn whose turn before failed has no previous run",
    async () => {
      const { steering } = await promptFor(
        [{ status: "failed" }, { status: "running" }],
        NEXT_TURN,
      );
      expect(steering.previousRun).toBeNull();
    },
  );

  concurrentTest(
    "a rerun after a succeeded run that isn't a steer starts fresh with no prompt lines",
    async () => {
      const { steering, text } = await promptFor([
        { status: "succeeded", workBranch: "scarn/propose-fix-1" },
        { status: "running" },
      ]);
      expect(steering.previousRun).toBeNull();
      expect(text).toBe("");
    },
  );

  concurrentTest(
    "a steer after a succeeded run continues it and keeps the findings line",
    async () => {
      const { steering, text } = await promptFor(
        [
          { status: "succeeded", workBranch: "scarn/propose-fix-1" },
          { status: "running" },
        ],
        FIRST,
        "main",
        null,
        true,
      );
      expect(steering.continuedBranch).toEqual({
        from: "previous_run",
        workBranch: "scarn/propose-fix-1",
      });
      expect(text).not.toContain("Messages from the user");
      expect(text).toContain("Its findings: .scarn/previous-run/findings.json");
      expect(text).not.toContain("so it has no findings");
    },
  );

  concurrentTest(
    "a step that sets a base branch says so, not the upstream branch",
    async () => {
      const { text } = await promptFor(
        [{ status: "failed" }, { status: "running" }],
        FIRST,
        null,
        "ephemeral-{{env.TICKET_NUMBER}}",
        true,
      );
      expect(text).toContain(
        "so your work branch starts from the step's base branch.",
      );
      expect(text).not.toContain("upstream branch");
    },
  );

  concurrentTest(
    "a commit step is told it is on that commit, whatever branch an earlier run left",
    async () => {
      for (const workBranch of [null, "scarn/propose-fix-1"]) {
        const { text } = await promptFor(
          [{ status: "succeeded", workBranch }, { status: "running" }],
          FIRST,
          null,
          null,
          true,
          true,
        );
        expect(text).toContain(
          "The repository is checked out at the exact commit this step names, detached, with no work branch.",
        );
        expect(text).not.toContain("work branch starts from");
      }
    },
  );
});
