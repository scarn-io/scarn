import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversationMessages, conversations, taskRuns } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";
import {
  at,
  createRunsProject,
  listRuns,
  seedTask,
  type RunsProject,
} from "./project-runs-test-support";
import { seedChat } from "./project-runs-chat-support";

/**
 * A conversation with several Tasks in the Runs list (decision 27 of
 * `docs/plans/conversations-never-end.md`): one row per Task, each linking to
 * its own Task page (which shows the whole conversation), with its own answer.
 */
describe("project runs: a conversation's Tasks", () => {
  let project: RunsProject;

  beforeAll(async () => {
    project = await createRunsProject();
  });

  const answer = async (input: {
    conversationId: UuidV7;
    taskId: UuidV7;
    body: string;
    minute: number;
  }) => {
    const runId = createUuidV7();
    await getDb()
      .insert(taskRuns)
      .values({
        id: runId,
        taskId: input.taskId,
        turn: 1,
        attempt: 1,
        projectId: project.projectId,
        workItemId: null,
        status: "succeeded",
        startedAt: at(input.minute),
      });
    await getDb()
      .insert(conversationMessages)
      .values({
        id: createUuidV7(),
        conversationId: input.conversationId,
        authorKind: "agent",
        taskRunId: runId,
        body: input.body,
        createdAt: at(input.minute),
      });
  };

  concurrentTest(
    "a chat and its follow-up are two rows, each with its own answer and link",
    async () => {
      const { conversationId, taskId: first } = await seedChat({
        projectId: project.projectId,
        taskStatus: "succeeded",
        minute: 20,
        createdByUserId: project.owner.userId,
        question: "Where do the kestrel tests run?",
      });
      await answer({
        conversationId,
        taskId: first,
        body: "In CI.",
        minute: 21,
      });
      const followUp = await seedTask({
        projectId: project.projectId,
        workItemId: null,
        status: "succeeded",
        minute: 30,
        startedByUserId: project.owner.userId,
        conversationId,
        previousTaskId: first,
      });
      await answer({
        conversationId,
        taskId: followUp,
        body: "Docker is too slow there.",
        minute: 31,
      });
      await getDb()
        .update(conversations)
        .set({ status: "idle", updatedAt: at(31) })
        .where(eq(conversations.id, conversationId));

      const { runs } = await listRuns(project.owner, project.projectId, {
        q: "kestrel",
      });

      expect(runs).toMatchObject([
        {
          id: followUp,
          type: "task",
          title: "Where do the kestrel tests run?",
          status: "done",
          statusLine: "Docker is too slow there.",
          href: `runs/tasks/${followUp}`,
          updatedAt: at(31).toISOString(),
        },
        {
          id: first,
          type: "task",
          title: "Where do the kestrel tests run?",
          status: "done",
          statusLine: "In CI.",
          href: `runs/tasks/${first}`,
          updatedAt: at(20).toISOString(),
        },
      ]);
    },
  );
});
