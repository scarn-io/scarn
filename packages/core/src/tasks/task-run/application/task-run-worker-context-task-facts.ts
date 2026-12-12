import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import { taskGrants, type Grant } from "@scarn/core/tasks/task/domain/grants";
import type { ExtraConnector } from "@scarn/core/tasks/task/domain/task-environment-selection";
import { turnsLeft } from "@scarn/core/tasks/task/domain/task-turns";
import type { TaskRunEntity } from "../domain/task-run-entity";

export type TaskFacts = {
  turnsRemaining: number | null;
  grants: Grant[];
  grantRequests: boolean;
  chatConversationId: UuidV7 | null;
  /** Whether the Task is a designer chat (its chat config's `features.designer`). */
  designer: boolean;
  /** The Task's conversation, whatever kind of Task it is. */
  conversationId: UuidV7 | null;
  /**
   * For turn 1 of a follow-up (a Task in a conversation with a
   * `previousTaskId`), the Task it follows; null otherwise.
   */
  followedTaskId: UuidV7 | null;
  extraConnectors: ExtraConnector[];
  declaredErrors: string[];
  stepDefinitionKey: string | null;
};

/**
 * What `run`'s Task contributes: how many more times `run` may hand over (its
 * turns left as of `run`, the turns before it counting as used), which work items its agent may change and
 * whether it may ask for more, the
 * conversation of a chat (a Task marked with a chat config), its own conversation and
 * the Task a follow-up's turn 1 follows, the extra connectors it
 * selected, and the key and error names of the step definition it came from.
 */
export const loadTaskFacts = async (
  run: Pick<TaskRunEntity, "taskId" | "turn" | "workItemId">,
  deps: {
    taskRepo: Pick<TaskRepo, "loadRunFacts">;
    stepDefinitionRepo: Pick<StepDefinitionRepo, "load">;
  },
): Promise<TaskFacts> => {
  const task = await deps.taskRepo.loadRunFacts(run.taskId);
  const grants = task
    ? [...task.grants]
    : taskGrants([], { workItemId: run.workItemId });
  const chatConversationId =
    task?.chatConfig != null ? task.conversationId : null;
  const extraConnectors = task?.environmentSelection?.extraConnectors ?? [];
  const stepDefinition = task?.stepDefinitionId
    ? await deps.stepDefinitionRepo.load(task.stepDefinitionId)
    : null;
  const declaredErrors = stepDefinition ? [...stepDefinition.errors] : [];
  const turnsRemaining = task ? turnsLeft(task, run.turn - 1) : null;
  return {
    turnsRemaining,
    grants,
    grantRequests: task?.grantRequests ?? false,
    chatConversationId,
    designer: task?.chatConfig?.features.designer ?? false,
    conversationId: task?.conversationId ?? null,
    followedTaskId:
      run.turn === 1 && task?.conversationId ? task.previousTaskId : null,
    extraConnectors,
    declaredErrors,
    stepDefinitionKey: stepDefinition?.key ?? null,
  };
};
