/**
 * DB-backed coverage for a chat's work item tools (decision 9 of
 * `docs/plans/explicit-chats.md`): the project's chat defaults'
 * `features.workItems` become the chat Task's grants, its prompt gets a
 * section per grant, a follow-up inherits them, and a `create` grant on
 * `project` lets the run create a top-level work item.
 */
import { afterEach, describe, expect } from "bun:test";
import { workItemPrompt } from "@scarn/sdk/definitions/steps/work-item-features";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { saveProjectChatDefaults } from "@/conversations/chat-config/application/save-project-chat-defaults";
import type { ChatConfigLayer } from "@/conversations/chat-config/domain/chat-config";
import { getDb } from "@/lib/db";
import { Result } from "@/lib/result";
import type { Grant } from "@/tasks/task/domain/grants";
import { parseWorkItemId } from "@/work-items/work-item/domain/work-item-id";
import { DrizzleWorkItemRepo } from "@/work-items/work-item/infra/drizzle-work-item-repo";
import { serialTest } from "tests/utils";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

const CREATE_INTAKE: Grant = {
  resource: "workItem",
  action: "create",
  scope: "project",
  labels: ["intake"],
};

describe("repo conversations: work item tools", () => {
  const { h, created, claim, answer, reply, latestOf, statusOf } =
    createRepoConversationHarness();
  const workItemRepo = new DrizzleWorkItemRepo();

  const saveDefaults = async (chatDefaults: ChatConfigLayer | null) =>
    Result.unwrap(
      await getDb().transaction(
        async (tx) =>
          await saveProjectChatDefaults(
            { projectId: h.requireSetup().projectId, chatDefaults },
            h.appContext,
            tx,
          ),
      ),
    );

  afterEach(async () => {
    await saveDefaults(null);
  });

  serialTest(
    "a chat with create on project gets the grant and its prompt section, and creates a work item",
    async () => {
      await saveDefaults({ features: { workItems: [CREATE_INTAKE] } });
      const chat = await created();
      const claimToken = await claim(chat.taskRunId);
      const context = await h.workerContext(chat.taskRunId, claimToken);

      expect(context.task.workItemId).toBeNull();
      expect(context.task.grants).toEqual([CREATE_INTAKE]);
      const prompt = context.agentPrompt.promptText;
      expect(prompt).toContain(workItemPrompt(CREATE_INTAKE));
      expect(prompt).not.toContain(
        "Do not create, change or close work items.",
      );

      const workItemId = parseWorkItemId(createUuidV7());
      const response = await h.apiClient.api["task-runs"]({
        taskRunId: chat.taskRunId,
      })["work-item-creates"].post({
        claimToken,
        workItemId,
        scope: "project",
        platformKey: `chat-${crypto.randomUUID()}`,
        title: "Found in a chat",
        description: "Raised while answering a question.",
        labels: ["intake"],
      });

      expect(response.status).toBe(201);
      expect(response.data).toEqual({ workItemId, created: true });
      expect(await workItemRepo.load(workItemId)).toMatchObject({
        projectId: h.requireSetup().projectId,
        parentWorkItemId: null,
        spawnedByTaskId: chat.taskId,
        labels: ["intake"],
      });
    },
  );

  serialTest(
    "a chat without work item grants has none, and its create is refused",
    async () => {
      const chat = await created();
      const claimToken = await claim(chat.taskRunId);
      const context = await h.workerContext(chat.taskRunId, claimToken);

      expect(context.task.grants).toEqual([]);
      expect(context.agentPrompt.promptText).toContain(
        "Do not create, change or close work items.",
      );
      const response = await h.apiClient.api["task-runs"]({
        taskRunId: chat.taskRunId,
      })["work-item-creates"].post({
        claimToken,
        workItemId: parseWorkItemId(createUuidV7()),
        scope: "project",
        platformKey: `chat-${crypto.randomUUID()}`,
        title: "Not allowed",
        description: "No grant.",
      });
      expect(response.error?.status).toBe(422);
    },
  );

  serialTest("a follow-up inherits the chat's grants", async () => {
    await saveDefaults({ features: { workItems: [CREATE_INTAKE] } });
    const chat = await created();
    await answer(chat.taskRunId, "Filed it.");
    await saveDefaults(null);

    expect(
      (await reply(parseUuidV7(chat.conversationId), "Thanks")).status,
    ).toBe(200);
    const followUp = await latestOf(chat.conversationId);
    expect(followUp.taskId).not.toBe(chat.taskId);
    expect(followUp.task.grants).toEqual([CREATE_INTAKE]);
  });

  serialTest("self scope is refused when saving the defaults", async () => {
    expect(
      await statusOf(
        saveDefaults({
          features: {
            workItems: [
              { resource: "workItem", action: "comment", scope: "self" },
            ],
          },
        }),
      ),
    ).toEqual({ status: 422, code: "CHAT_CONFIG_GRANT_SCOPE" });
  });
});
