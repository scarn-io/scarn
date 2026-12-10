import { describe, expect } from "bun:test";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { BUILT_IN_CHAT_CONFIG } from "@scarn/core/conversations/chat-config/domain/chat-config";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  apiClient,
  createRunsProject,
  seedTask,
  seedWorkItem,
  type RunsProject,
} from "../../project-runs/integration/project-runs-test-support";
import { seedChat } from "../../project-runs/integration/project-runs-chat-support";

type TasksQuery = {
  waitingOnMe?: boolean;
  status?: "failed";
  startedByMe?: boolean;
};

/**
 * The inbox's waiting rule (decision 25 of
 * `docs/plans/conversations-never-end.md`): only a paused `turns` Task waits
 * on a person; a chat that answered, and a chat's Tasks before its latest,
 * don't. Reads the same queries `apps/next/components/inbox/inbox-api.ts` does.
 */
describe("project inbox: conversations", () => {
  const inboxTasks = async (project: RunsProject, query: TasksQuery) =>
    (
      await unwrapAsync(
        apiClient.api.projects({ projectId: project.projectId }).tasks.get({
          query: { ...query, excludeEndedChats: true, limit: 100 },
          headers: { ...project.owner.authHeaders },
        }),
      )
    ).tasks.map((task) => task.id);

  const summary = async (project: RunsProject) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId: project.projectId })
        .inbox.summary.get({ headers: { ...project.owner.authHeaders } }),
    );

  const chat = async (
    project: RunsProject,
    taskStatus: "succeeded" | "failed",
    minute: number,
  ) =>
    await seedChat({
      projectId: project.projectId,
      taskStatus,
      minute,
      createdByUserId: project.owner.userId,
      answer: "It runs in CI.",
    });

  const followUp = async (
    project: RunsProject,
    followed: { conversationId: UuidV7; taskId: UuidV7 },
    status: "succeeded" | "failed" | "running",
    minute: number,
  ) =>
    await seedTask({
      projectId: project.projectId,
      workItemId: null,
      status,
      minute,
      startedByUserId: project.owner.userId,
      conversationId: followed.conversationId,
      previousTaskId: followed.taskId,
      chatConfig: BUILT_IN_CHAT_CONFIG,
    });

  concurrentTest(
    "an idle chat whose Task answered isn't waiting on anyone",
    async () => {
      const project = await createRunsProject();
      await chat(project, "succeeded", 1);

      expect(await inboxTasks(project, { waitingOnMe: true })).toEqual([]);
      expect(await summary(project)).toMatchObject({
        waitingOnMe: 0,
        waitingOnOthers: 0,
      });
    },
  );

  concurrentTest("a paused turns Task waits on its people", async () => {
    const project = await createRunsProject();
    const workItem = await seedWorkItem({
      projectId: project.projectId,
      title: "Grill the plan",
      createdByUserId: project.owner.userId,
    });
    const paused = await seedTask({
      projectId: project.projectId,
      workItemId: workItem.id,
      status: "waiting_for_person",
      minute: 2,
      maxTurns: 3,
    });

    expect(await inboxTasks(project, { waitingOnMe: true })).toEqual([paused]);
    expect((await summary(project)).waitingOnMe).toBe(1);
  });

  concurrentTest(
    "a chat's earlier Tasks leave the inbox once a follow-up takes over",
    async () => {
      const project = await createRunsProject();
      await followUp(
        project,
        await chat(project, "succeeded", 1),
        "succeeded",
        2,
      );
      await followUp(project, await chat(project, "failed", 3), "running", 4);
      const failedFollowUp = await followUp(
        project,
        await chat(project, "succeeded", 5),
        "failed",
        6,
      );

      expect(await inboxTasks(project, { waitingOnMe: true })).toEqual([]);
      expect(
        await inboxTasks(project, { status: "failed", startedByMe: true }),
      ).toEqual([failedFollowUp]);
      expect(await summary(project)).toMatchObject({
        waitingOnMe: 0,
        failedStartedByMe: 1,
      });
    },
  );
});
