import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  max,
  ne,
  notExists,
} from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  conversationMessages,
  conversations,
  standaloneConversationTurns,
  tasks,
} from "@scarn/core/lib/db/schema";
import { PersistenceError } from "@scarn/core/lib/errors";
import { readStoredConversationMessageExternalAuthor } from "../contracts/conversation-message-author-stored";
import type {
  ConversationRepo,
  WorkItemConversationSummary,
} from "../application/conversation-repo";
import { ConversationEntity } from "../domain/conversation-entity";
import { ConversationMessageEntity } from "../domain/conversation-message-entity";
import { type ConversationMessageKind } from "../contracts/conversation-message-terms";

type ConversationRow = typeof conversations.$inferSelect;
type ConversationMessageRow = typeof conversationMessages.$inferSelect;

const toEntity = (row: ConversationRow): ConversationEntity =>
  ConversationEntity.rehydrate({
    id: row.id as UuidV7,
    projectId: row.projectId as UuidV7,
    workItemId: row.workItemId as UuidV7 | null,
    status: row.status,
    key: row.key,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

const toRow = (conversation: ConversationEntity) => ({
  id: conversation.id,
  projectId: conversation.projectId,
  workItemId: conversation.workItemId,
  status: conversation.status,
  key: conversation.key,
  createdAt: conversation.createdAt ?? new Date(),
  updatedAt: conversation.updatedAt ?? new Date(),
});

const toMessageEntity = (
  row: ConversationMessageRow,
): ConversationMessageEntity => {
  const authorExternal = readStoredConversationMessageExternalAuthor(
    row.authorExternalJson,
  );
  if (!authorExternal.success) {
    throw new PersistenceError(
      `Conversation message ${row.id} is unreadable: ${authorExternal.reason}`,
      "CONVERSATION_MESSAGES_ROW_UNREADABLE",
    );
  }
  return ConversationMessageEntity.rehydrate({
    id: row.id as UuidV7,
    conversationId: row.conversationId as UuidV7,
    authorKind: row.authorKind,
    authorUserId: row.authorUserId as UuidV7 | null,
    authorExternal: authorExternal.value,
    taskRunId: row.taskRunId as UuidV7 | null,
    deliveredToTaskRunId: row.deliveredToTaskRunId as UuidV7 | null,
    grantRequestId: row.grantRequestId as UuidV7 | null,
    kind: row.kind as ConversationMessageKind,
    quoteText: row.quoteText,
    body: row.body,
    createdAt: row.createdAt,
  });
};

const toMessageRow = (message: ConversationMessageEntity) => ({
  id: message.id,
  conversationId: message.conversationId,
  authorKind: message.authorKind,
  authorUserId: message.authorUserId,
  authorExternalJson: message.authorExternal,
  taskRunId: message.taskRunId,
  deliveredToTaskRunId: message.deliveredToTaskRunId,
  grantRequestId: message.grantRequestId,
  kind: message.kind,
  quoteText: message.quoteText,
  body: message.body,
  createdAt: message.createdAt ?? new Date(),
});

export class DrizzleConversationRepo implements ConversationRepo {
  async load(id: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    return row ? toEntity(row) : null;
  }

  async lock(id: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1)
      .for("update");
    return row ? toEntity(row) : null;
  }

  async create(conversation: ConversationEntity, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(conversations)
      .values(toRow(conversation))
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to create conversation ${conversation.id}`,
        "CONVERSATION_CREATE_FAILED",
      );
    }
    return toEntity(row);
  }

  async findOrCreateByKey(
    projectId: UuidV7,
    key: string,
    now: Date,
    dbExecutor: DbExecutor,
  ) {
    await dbExecutor
      .insert(conversations)
      .values(toRow(ConversationEntity.keyed({ projectId, key, now })))
      .onConflictDoNothing({
        target: [conversations.projectId, conversations.key],
      });
    const [row] = await dbExecutor
      .select()
      .from(conversations)
      .where(
        and(eq(conversations.projectId, projectId), eq(conversations.key, key)),
      )
      .limit(1)
      .for("update");
    if (!row) {
      throw new PersistenceError(
        `Failed to find or create the conversation keyed "${key}" in project ${projectId}`,
        "CONVERSATION_KEYED_CREATE_FAILED",
      );
    }
    return toEntity(row);
  }

  async save(conversation: ConversationEntity, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const { status, updatedAt } = toRow(conversation);
    const [row] = await db
      .update(conversations)
      .set({ status, updatedAt })
      .where(eq(conversations.id, conversation.id))
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to save conversation ${conversation.id}`,
        "CONVERSATION_SAVE_FAILED",
      );
    }
    return toEntity(row);
  }

  async delete(id: UuidV7, dbExecutor: DbExecutor) {
    await dbExecutor.delete(conversations).where(eq(conversations.id, id));
  }

  async deleteUnused(ids: readonly UuidV7[], dbExecutor: DbExecutor) {
    if (ids.length === 0) {
      return 0;
    }
    const rows = await dbExecutor
      .delete(conversations)
      .where(
        and(
          inArray(conversations.id, [...ids]),
          notExists(
            dbExecutor
              .select({ id: tasks.id })
              .from(tasks)
              .where(eq(tasks.conversationId, conversations.id)),
          ),
          notExists(
            dbExecutor
              .select({ id: standaloneConversationTurns.id })
              .from(standaloneConversationTurns)
              .where(
                and(
                  eq(
                    standaloneConversationTurns.conversationId,
                    conversations.id,
                  ),
                  eq(standaloneConversationTurns.state, "pending"),
                ),
              ),
          ),
        ),
      )
      .returning({ id: conversations.id });
    return rows.length;
  }

  async insertMessage(
    message: ConversationMessageEntity,
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(conversationMessages)
      .values(toMessageRow(message))
      .returning();
    if (!row) {
      throw new PersistenceError(
        `Failed to create conversation message ${message.id}`,
        "CONVERSATION_MESSAGE_CREATE_FAILED",
      );
    }
    return toMessageEntity(row);
  }

  async findIdByAgentTaskRunId(taskRunId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ conversationId: conversationMessages.conversationId })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.taskRunId, taskRunId),
          eq(conversationMessages.authorKind, "agent"),
        ),
      )
      .limit(1);
    return row ? (row.conversationId as UuidV7) : null;
  }

  async listMessages(conversationId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(
        asc(conversationMessages.createdAt),
        asc(conversationMessages.id),
      );
    return rows.map(toMessageEntity);
  }

  async findLastAgentMessage(conversationId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversationMessages.authorKind, "agent"),
        ),
      )
      .orderBy(
        desc(conversationMessages.createdAt),
        desc(conversationMessages.id),
      )
      .limit(1);
    return row ? toMessageEntity(row) : null;
  }

  async hasPersonMessage(conversationId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversationMessages.authorKind, "person"),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async listMessagesByConversationIds(
    conversationIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ) {
    if (conversationIds.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(conversationMessages)
      .where(inArray(conversationMessages.conversationId, [...conversationIds]))
      .orderBy(
        asc(conversationMessages.createdAt),
        asc(conversationMessages.id),
      );
    return rows.map(toMessageEntity);
  }

  async listUndeliveredInbound(
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ) {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          ne(conversationMessages.authorKind, "agent"),
          isNull(conversationMessages.deliveredToTaskRunId),
        ),
      )
      .orderBy(
        asc(conversationMessages.createdAt),
        asc(conversationMessages.id),
      );
    return rows.map(toMessageEntity);
  }

  async markDelivered(
    messageIds: readonly UuidV7[],
    taskRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ) {
    if (messageIds.length === 0) {
      return;
    }
    const db = dbExecutor ?? getDb();
    await db
      .update(conversationMessages)
      .set({ deliveredToTaskRunId: taskRunId })
      .where(inArray(conversationMessages.id, [...messageIds]));
  }

  async listByWorkItemId(
    workItemId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<WorkItemConversationSummary[]> {
    const db = dbExecutor ?? getDb();
    const lastMessageAt = max(conversationMessages.createdAt);
    const rows = await db
      .select({ conversation: conversations, lastMessageAt })
      .from(conversations)
      .leftJoin(
        conversationMessages,
        eq(conversationMessages.conversationId, conversations.id),
      )
      .where(eq(conversations.workItemId, workItemId))
      .groupBy(conversations.id)
      .orderBy(desc(conversations.createdAt), desc(conversations.id));
    return rows.map((row) => ({
      conversation: toEntity(row.conversation),
      lastMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt) : null,
    }));
  }
}
