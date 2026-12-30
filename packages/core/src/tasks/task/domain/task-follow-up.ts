/**
 * Follow-up Tasks and the next turn (decisions 15 and 16 of
 * `docs/plans/conversations-never-end.md`): whether a Task takes a person's
 * message as its next turn, the follow-up that takes it otherwise, and that
 * follow-up starting once its conversation's turn ends.
 */
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import { TaskEntity } from "./task-entity";
import { type TaskStatus } from "../contracts/task-status";
import type { NewTaskRunProps } from "./task-instructions";
import { taskMayRequestGrants } from "./task-grant-requests";

const ENDED: readonly TaskStatus[] = ["succeeded", "failed", "cancelled"];

/**
 * Whether a person's message after `latestTurn` is `task`'s next turn
 * (decision 15.3): it pauses (`turns` mode), hasn't ended, and turn
 * `latestTurn + 1` exists. A Task may hand over `maxTurns` times, so its
 * last turn is `maxTurns + 1`.
 */
export const continuesAfter = (
  task: Pick<TaskEntity, "maxTurns" | "status">,
  latestTurn: number,
): boolean =>
  task.maxTurns !== null &&
  !ENDED.includes(task.status) &&
  latestTurn <= task.maxTurns;

/**
 * A follow-up of `task` (decision 16): a new Task in its conversation with
 * its kind, instructions, execution config, environment, grants (approved
 * ones too), work item, retry policy, log setting and chat config (a copy:
 * a follow-up of a chat is a chat, whatever the defaults are now). It has no result
 * schema, no turns (default mode), and no pipeline, automation or schedule
 * owning it, so it never advances one. Only a chat's follow-up may ask for
 * grants (`taskMayRequestGrants`): a default-mode step Task can't.
 */
export const followUpOf = (
  task: TaskEntity,
  props: {
    id?: UuidV7 | undefined;
    status: Extract<
      TaskStatus,
      "queued" | "waiting_for_turn" | "waiting_for_concurrency_slot"
    >;
    now: Date;
  },
): TaskEntity => {
  if (task.conversationId === null) {
    throw new CoreValidationError(
      `Task ${task.id} has no conversation to follow up in`,
      "TASK_FOLLOW_UP_WITHOUT_CONVERSATION",
    );
  }
  return TaskEntity.rehydrate({
    ...task.toJSON(),
    id: props.id ?? createUuidV7(),
    resultSchemaJson: null,
    grantRequests: taskMayRequestGrants({
      kind: task.kind,
      workItemId: task.workItemId,
      stepDefinitionId: task.stepDefinitionId,
      startedByUserId: task.startedByUserId,
      maxTurns: null,
      startedByAutomationId: null,
      startedByScheduleId: null,
      chat: task.chatConfig
        ? { designer: task.chatConfig.features.designer }
        : null,
    }),
    heldWorkItemChanges: [],
    maxTurns: null,
    status: props.status,
    resultJson: null,
    errorJson: null,
    startedByAutomationId: null,
    previousTaskId: task.id,
    startedByScheduleId: null,
    scheduledFor: null,
    pipelineRunId: null,
    createdAt: props.now,
    updatedAt: props.now,
  });
};

/**
 * A follow-up that waited for its conversation's running turn starts:
 * `queued` with attempt 1 of turn 1.
 */
export const startWaitingTurn = (
  followUp: TaskEntity,
  props: Omit<NewTaskRunProps, "status">,
): { task: TaskEntity; run: TaskRunEntity } => {
  if (followUp.status !== "waiting_for_turn") {
    throw new CoreValidationError(
      `Task ${followUp.id} is ${followUp.status}, not waiting for its turn`,
      "TASK_NOT_WAITING_FOR_TURN",
    );
  }
  const task = TaskEntity.rehydrate({
    ...followUp.toJSON(),
    status: "queued",
    updatedAt: props.now,
  });
  return { task, run: task.startRun({ ...props, status: "queued" }) };
};
