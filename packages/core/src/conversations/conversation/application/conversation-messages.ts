/**
 * Writes to a conversation that aren't a person's message (that's
 * `sendMessage`): a `system` message for an action a person took, and
 * handing pending messages to the agent's run.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { ConversationEntity } from "../domain/conversation-entity";
import { ConversationMessageEntity } from "../domain/conversation-message-entity";
import type { ConversationRepo } from "./conversation-repo";

export type ConversationWriteDeps = {
  userAuthz: UserAuthorizationService;
  conversationRepo: ConversationRepo;
  timeProvider: TimeProvider;
};

/**
 * Records an action a person took without writing, while the latest Task
 * waits for them (the caller's check): a `system` message (linked to the grant request it
 * decided, if any), with the conversation's next status.
 * Locks the row, so it must run in a transaction. The caller checks
 * permissions.
 */
export const postConversationSystemMessage = async (
  conversation: ConversationEntity,
  message: string | { body: string; grantRequestId: UuidV7 },
  next: (conversation: ConversationEntity, now: Date) => ConversationEntity,
  deps: Omit<ConversationWriteDeps, "userAuthz"> & { actorId: UuidV7 },
  tx: DbExecutor,
): Promise<ConversationEntity> => {
  const now = deps.timeProvider.now();
  const saved = await deps.conversationRepo.save(next(conversation, now), tx);
  await deps.conversationRepo.insertMessage(
    ConversationMessageEntity.system({
      conversationId: conversation.id,
      authorUserId: deps.actorId,
      ...(typeof message === "string" ? { body: message } : message),
      createdAt: now,
    }),
    tx,
  );
  return saved;
};

/**
 * Hands every undelivered person and system message to `taskRunId` and gives
 * the agent the floor (`working`). Locks the row, so a message sent while
 * this runs either makes it in or is refused afterwards. Returns the
 * delivered messages, oldest first; none when the conversation is missing or
 * not `queued`.
 */
export const deliverPendingMessages = async (
  conversationId: UuidV7,
  taskRunId: UuidV7,
  deps: Pick<ConversationWriteDeps, "conversationRepo" | "timeProvider">,
  tx: DbExecutor,
): Promise<ConversationMessageEntity[]> => {
  const conversation = await deps.conversationRepo.lock(conversationId, tx);
  if (!conversation || conversation.status !== "queued") {
    return [];
  }
  const pending = await deps.conversationRepo.listUndeliveredInbound(
    conversationId,
    tx,
  );
  await deps.conversationRepo.markDelivered(
    pending.map((message) => message.id),
    taskRunId,
    tx,
  );
  await deps.conversationRepo.save(
    conversation.deliver(deps.timeProvider.now()),
    tx,
  );
  return pending.map((message) =>
    ConversationMessageEntity.rehydrate({
      ...message.toJSON(),
      deliveredToTaskRunId: taskRunId,
    }),
  );
};
