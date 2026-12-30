import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "../contracts/conversation-message-terms";

export const keyedInputMessageBody = (input: AnyJsonValue | null): string => {
  const json = JSON.stringify(input, null, 2);
  return json.length <= CONVERSATION_MESSAGE_BODY_MAX_LENGTH
    ? json
    : `${json.slice(0, CONVERSATION_MESSAGE_BODY_MAX_LENGTH - 1)}…`;
};

/** Resolve at claim, not delivery: earlier queued turns may have saved a newer session. */
export const newestSessionTaskOfStep = async (
  conversationId: UuidV7,
  step: StepDefinitionEntity,
  deps: {
    taskRunRepo: Pick<TaskRunRepo, "listSavedSessions">;
    taskRepo: Pick<TaskRepo, "load">;
    stepDefinitionRepo: Pick<StepDefinitionRepo, "load">;
  },
  tx: DbExecutor,
): Promise<UuidV7 | null> => {
  const sessions = await deps.taskRunRepo.listSavedSessions(
    { conversationId },
    tx,
  );
  const checked = new Set<UuidV7>();
  for (const session of [...sessions].reverse()) {
    if (checked.has(session.taskId)) continue;
    checked.add(session.taskId);
    const task = await deps.taskRepo.load(session.taskId, tx);
    if (!task?.stepDefinitionId) continue;
    if (task.stepDefinitionId === step.id) return task.id;
    const other = await deps.stepDefinitionRepo.load(task.stepDefinitionId, tx);
    if (other?.key === step.key) return task.id;
  }
  return null;
};
