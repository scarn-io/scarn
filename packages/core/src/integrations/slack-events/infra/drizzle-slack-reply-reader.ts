import { and, eq, isNull } from "drizzle-orm";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { isUuidV7, parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import {
  concurrencyGroups,
  conversationMessages,
  conversations,
  taskConcurrencyGroups,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import type {
  SlackReplyAnswer,
  SlackReplyFailedRun,
  SlackReplyReader,
  SlackReplyTask,
} from "../application/slack-reply-reader";

export class DrizzleSlackReplyReader implements SlackReplyReader {
  async task(taskId: string): Promise<SlackReplyTask | null> {
    if (!isUuidV7(taskId)) return null;
    const db = getDb();
    const [task] = await db
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        status: tasks.status,
      })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!task) return null;
    let waiting: SlackReplyTask["waiting"] = null;
    if (task.status === "waiting_for_concurrency_slot") {
      const [named] = await db
        .select({ name: concurrencyGroups.name })
        .from(taskConcurrencyGroups)
        .innerJoin(
          concurrencyGroups,
          eq(concurrencyGroups.id, taskConcurrencyGroups.concurrencyGroupId),
        )
        .where(
          and(
            eq(taskConcurrencyGroups.taskId, task.id),
            eq(concurrencyGroups.kind, "named"),
            isNull(concurrencyGroups.deletedAt),
          ),
        )
        .limit(1);
      waiting = { group: named?.name ?? null };
    }
    return {
      id: parseUuidV7(task.id),
      projectId: parseUuidV7(task.projectId),
      waiting,
    };
  }

  async answer(agentMessageId: string): Promise<SlackReplyAnswer | null> {
    if (!isUuidV7(agentMessageId)) return null;
    const [row] = await getDb()
      .select({
        body: conversationMessages.body,
        taskId: taskRuns.taskId,
        projectId: conversations.projectId,
        workBranch: taskRuns.workBranch,
        headCommit: taskRuns.headCommit,
      })
      .from(conversationMessages)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMessages.conversationId),
      )
      .innerJoin(taskRuns, eq(taskRuns.id, conversationMessages.taskRunId))
      .where(
        and(
          eq(conversationMessages.id, agentMessageId),
          eq(conversationMessages.authorKind, "agent"),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      body: row.body,
      taskId: parseUuidV7(row.taskId),
      projectId: parseUuidV7(row.projectId),
      branch: row.workBranch && row.headCommit ? row.workBranch : null,
    };
  }

  async failedRun(runId: string): Promise<SlackReplyFailedRun | null> {
    if (!isUuidV7(runId)) return null;
    const [row] = await getDb()
      .select({
        taskId: taskRuns.taskId,
        projectId: taskRuns.projectId,
        status: taskRuns.status,
        errorJson: taskRuns.errorJson,
      })
      .from(taskRuns)
      .where(eq(taskRuns.id, runId))
      .limit(1);
    if (!row) return null;
    return {
      taskId: parseUuidV7(row.taskId),
      projectId: parseUuidV7(row.projectId),
      status: row.status,
      errorJson: row.errorJson as AnyJsonValue | null,
    };
  }
}
