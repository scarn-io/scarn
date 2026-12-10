import { access, mkdir, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import {
  FINISH_TASK_ACCEPTED_MESSAGE,
  FINISH_TASK_REFUSED_MESSAGE,
  FINISH_TASK_RELATIVE_PATH,
  finishTask,
} from "./scarn-finish-task";

async function workspaceWith(
  resultSchemaJson: Record<string, unknown> | null,
): Promise<string> {
  const workspacePath = await mkdtemp(
    path.join(os.tmpdir(), "scarn-finish-task-"),
  );
  await mkdir(path.join(workspacePath, ".scarn/current-execution"), {
    recursive: true,
  });
  await Bun.write(
    path.join(workspacePath, ".scarn/current-execution/execution.json"),
    JSON.stringify({
      taskRunId: "task-1",
      resultSchemaJson,
      turnsRemaining: 3,
    }),
  );
  return workspacePath;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

describe("finishTask", () => {
  test.concurrent(
    "refuses without writing the marker when the step has a result schema",
    async () => {
      const workspacePath = await workspaceWith({ type: "object" });

      expect(await finishTask(workspacePath)).toBe(FINISH_TASK_REFUSED_MESSAGE);
      expect(
        await exists(path.join(workspacePath, FINISH_TASK_RELATIVE_PATH)),
      ).toBe(false);
    },
  );

  test.concurrent(
    "writes the marker and tells the agent to end its turn on a step without findings",
    async () => {
      const workspacePath = await workspaceWith(null);

      expect(await finishTask(workspacePath)).toBe(
        FINISH_TASK_ACCEPTED_MESSAGE,
      );
      const marker = JSON.parse(
        await readFile(
          path.join(workspacePath, FINISH_TASK_RELATIVE_PATH),
          "utf8",
        ),
      ) as { finishedAt?: unknown };
      expect(typeof marker.finishedAt).toBe("string");
    },
  );
});
