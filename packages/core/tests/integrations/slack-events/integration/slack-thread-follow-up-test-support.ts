import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import { unwrapAsync } from "tests/utils";
import { uniqueTs, type Thread } from "./slack-message-outbox-test-support";
import type { SlackMentionProject } from "./slack-mention-test-support";

/** Helpers for the thread follow-up tests: a thread's Tasks, runs and messages, and events posted in it. */

export const conversationOf = (thread: Thread) => {
  const { conversationId } = thread.task;
  if (!conversationId) throw new Error("Expected the chat's conversation");
  return conversationId;
};

export const tasksIn = (thread: Thread) =>
  getDb()
    .select()
    .from(tasks)
    .where(eq(tasks.conversationId, conversationOf(thread)))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));

export const runsOf = (taskId: string) =>
  getDb()
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.taskId, taskId))
    .orderBy(asc(taskRuns.turn), asc(taskRuns.attempt));

export const liveRunsIn = async (thread: Thread) => {
  const ids = (await tasksIn(thread)).map((task) => task.id);
  return await getDb()
    .select()
    .from(taskRuns)
    .where(
      and(
        inArray(taskRuns.taskId, ids),
        inArray(taskRuns.status, ["queued", "running"]),
      ),
    );
};

export const messagesIn = (thread: Thread) =>
  getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.conversationId, conversationOf(thread)))
    .orderBy(asc(conversationMessages.createdAt));

/** Posts an event in the thread and waits for it; returns its recorded row. */
export const postInThread = async (
  project: SlackMentionProject,
  thread: Thread,
  overrides: Record<string, unknown> = {},
) => {
  const { h } = project;
  const ts = uniqueTs();
  const { eventId } = await h.postEvent({
    teamId: h.slack.teamId,
    event: h.mention({ ts, event_ts: ts, thread_ts: thread.ts, ...overrides }),
  });
  await h.settle();
  const [row] = await h.rows(eventId);
  if (!row) throw new Error("Expected the event to be recorded");
  return { ts, row };
};

export const followUpTaskOf = async (thread: Thread, taskId: string | null) => {
  const task = (await tasksIn(thread)).find((each) => each.id === taskId);
  if (!task) throw new Error("Expected the follow-up to name a Task");
  return task;
};

export const yieldRun = async (
  project: SlackMentionProject,
  taskRunId: string,
  message: string,
  extra: {
    workBranch?: string;
    headCommit?: string;
    saveSession?: boolean;
    claimToken?: string;
  } = {},
) => {
  const claimToken = extra.claimToken ?? (await project.claim(taskRunId));
  if (!extra.claimToken) {
    await project.workerContext(taskRunId, claimToken);
  }
  const routes = project.apiClient.api["task-runs"]({ taskRunId });
  const session = extra.saveSession
    ? await unwrapAsync(
        routes["session-upload-url"].post(
          { claimToken, sizeBytes: 128 },
          { headers: project.headers },
        ),
      )
    : null;
  await unwrapAsync(
    routes.yields.post(
      {
        claimToken,
        message,
        ...(extra.workBranch ? { workBranch: extra.workBranch } : {}),
        ...(extra.headCommit ? { headCommit: extra.headCommit } : {}),
        ...(session
          ? { sessionObjectKey: session.objectKey, sessionSizeBytes: 128 }
          : {}),
      },
      { headers: project.headers },
    ),
  );
  return session?.objectKey ?? null;
};

export const failRun = async (
  project: SlackMentionProject,
  taskRunId: string,
) => {
  const claimToken = await project.claim(taskRunId);
  await unwrapAsync(
    project.apiClient.api["task-runs"]({ taskRunId }).completions.post(
      {
        claimToken,
        status: "failed",
        resultJson: null,
        errorJson: { name: "Error", message: "boom" },
      },
      { headers: project.headers },
    ),
  );
};

export const onlyRunOf = async (taskId: string) => {
  const [run] = await runsOf(taskId);
  if (!run) throw new Error(`Expected a run of Task ${taskId}`);
  return run;
};
