import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import type { TaskRunEntity } from "../domain/task-run-entity";
import {
  buildChatRestoredMessage,
  buildRestoredSessionMessage,
  loadChatTurn,
  loadConversationContinuation,
  type ConversationContinuation,
  type ConversationContinuationDeps,
} from "./task-run-worker-context-conversation";
import {
  buildChatTurnPreamble,
  type ChatRepoContext,
} from "./task-run-worker-context-repo-ask";
import { loadRestoreSession } from "./task-run-worker-context-restore";
import type { LoadRunArtifacts } from "./task-run-worker-context-run-artifacts";
import type { StepSteering } from "./task-run-worker-context-steering";

/**
 * What a run carries on from: the conversation it answers (`continuation`)
 * and the saved session it restores (`restoreSession`). A chat's turn and a
 * follow-up's turn 1 (`followUpConversationId`, the conversation of the Task
 * it follows) read the whole conversation, delivering its new messages; any
 * other run reads what was delivered since the steering's previous run.
 * `continuedRunId` is the run whose session is restored.
 */
export const loadRunContinuation = async (input: {
  task: TaskRunEntity;
  steering: StepSteering;
  chat: ChatRepoContext | null;
  chatConversationId: UuidV7 | null;
  followUpConversationId: UuidV7 | null;
  continuedRunId: UuidV7 | null;
  latestGrantDecision: string | null;
  loadRunArtifacts: LoadRunArtifacts;
  objectStore: ObjectStore | null | undefined;
  deps: ConversationContinuationDeps;
}): Promise<{
  continuation: ConversationContinuation | null;
  restoreSession: TaskRunWorkerContextContract["restoreSession"];
}> => {
  const { task, chat, followUpConversationId } = input;
  const conversationId = input.chatConversationId ?? followUpConversationId;
  const continuation =
    conversationId !== null
      ? await loadChatTurn(
          {
            task,
            conversationId,
            currentTurnRunIds: input.steering.currentTurnRunIds,
          },
          input.deps,
        )
      : await loadConversationContinuation(
          { task, steering: input.steering },
          input.deps,
        );
  const message = continuation
    ? chat
      ? buildChatTurnPreamble(chat) + buildChatRestoredMessage(continuation)
      : followUpConversationId !== null
        ? buildChatRestoredMessage(continuation)
        : buildRestoredSessionMessage(
            continuation.delivered,
            input.latestGrantDecision,
          )
    : null;
  const restoreSession =
    task.kind === "agent"
      ? await loadRestoreSession({
          task,
          followUp: followUpConversationId !== null,
          from: input.continuedRunId,
          message,
          loadRunArtifacts: input.loadRunArtifacts,
          objectStore: input.objectStore,
        })
      : null;
  return { continuation, restoreSession };
};
