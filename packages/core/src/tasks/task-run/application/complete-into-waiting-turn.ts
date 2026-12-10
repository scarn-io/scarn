import type { z } from "zod";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import {
  takeWaitingTurn,
  type TakeWaitingTurnDeps,
} from "@scarn/core/tasks/task/application/take-waiting-turn";
import type { completeClaimedTaskRunInputSchema } from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import { taskRunSessionObjectKey } from "../domain/task-run-session-object-key";
import { chatHeadCommit } from "./chat-head-commit";
import type { EndedTaskSessions } from "./delete-task-sessions";
import type { TaskRunRepo } from "./task-run-repo";
import {
  holdWorkItemChanges,
  type SettleWorkItemChangesDeps,
} from "./settle-work-item-changes";
import {
  recordSessionSaved,
  releaseSupersededSessions,
  sessionScope,
  type TaskRunSessionsDeps,
} from "./task-run-sessions";

type CompletionInput = z.output<typeof completeClaimedTaskRunInputSchema>;

/**
 * The saved session a completion keeps on `run`: the one the worker reported
 * when the run succeeded, checked against the key the upload URL returned.
 * A failed run keeps none: a retry restores the turn before's session.
 */
export const keptSession = (
  run: TaskRunEntity,
  input: CompletionInput,
): { sessionObjectKey?: string; sessionSizeBytes?: number | null } => {
  if (!input.sessionObjectKey || input.status !== "succeeded") {
    return {};
  }
  if (input.sessionObjectKey !== taskRunSessionObjectKey(run.id)) {
    throw new CoreValidationError(
      "sessionObjectKey must be the key returned by the session upload URL",
      "TASK_SESSION_OBJECT_KEY_MISMATCH",
    );
  }
  return {
    sessionObjectKey: input.sessionObjectKey,
    sessionSizeBytes: input.sessionSizeBytes ?? null,
  };
};

/** The summary a Task with no result schema reported; "" for findings. */
const closingMessage = (task: TaskEntity, resultJson: AnyJsonValue): string =>
  task.resultSchemaJson === null &&
  resultJson !== null &&
  typeof resultJson === "object" &&
  !Array.isArray(resultJson) &&
  typeof resultJson["summary"] === "string"
    ? resultJson["summary"]
    : "";

export type CompleteIntoWaitingTurnDeps = TakeWaitingTurnDeps &
  Pick<SettleWorkItemChangesDeps, "taskRepo" | "workItemRepo"> &
  Omit<TaskRunSessionsDeps, "taskRunRepo"> & {
    taskRunRepo: TakeWaitingTurnDeps["taskRunRepo"] &
      Pick<TaskRunRepo, "save" | "clearSessions" | "listSavedSessions">;
    endedTaskSessions?: EndedTaskSessions | undefined;
  };

/**
 * Rule 5 (`takeWaitingTurn`): `run` reported success while a person's
 * message waited for its `turns` Task's next turn. The run's work item
 * changes are held on the Task as a hand-over's are, it's saved `yielded`
 * with its branches and session and without its result (discarded findings
 * aren't stored), and the Task queues its next turn. Returns the run as
 * saved, or null when a work item change was refused: nothing was written
 * and the completion goes on, failing the run as settling would.
 * `archiveLog` keeps the run's log, which the next turn reads back.
 */
export const completeIntoWaitingTurn = async (
  run: TaskRunEntity,
  task: TaskEntity,
  input: CompletionInput,
  archiveLog: (saved: TaskRunEntity) => Promise<unknown>,
  deps: CompleteIntoWaitingTurnDeps,
  tx: DbExecutor,
): Promise<TaskRunEntity | null> => {
  const now = deps.timeProvider.now();
  const held = await holdWorkItemChanges(
    task,
    input.workItemChanges ?? [],
    now,
    deps,
    tx,
  );
  if (held.refusal) {
    return null;
  }
  const saved = await deps.taskRunRepo.save(
    run.yield(now, {
      message: "",
      workBranch: input.workBranch,
      createdFromBranch: input.createdFromBranch,
      headCommit: chatHeadCommit(task, input),
      sessionRestored: input.sessionRestored,
      ...keptSession(run, input),
    }),
    tx,
  );
  if (saved.sessionObjectKey) {
    await recordSessionSaved(saved, deps, tx);
    await releaseSupersededSessions(sessionScope(held.task), deps, tx);
  }
  await archiveLog(saved);
  await takeWaitingTurn(
    saved,
    closingMessage(task, input.resultJson),
    deps,
    tx,
    held.task,
  );
  return saved;
};
