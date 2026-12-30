/**
 * DB-backed coverage for how a chat's config is resolved when it starts
 * (`startChat`): from the project's chat defaults, else the built-in config.
 * Each test sets the shared project's chat defaults and clears them after.
 */
import { afterEach, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import type { ChatConfigLayer } from "@/conversations/chat-config/contracts/chat-config";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { REPO_ASK_PROMPT } from "@/conversations/conversation/domain/repo-ask-prompt";
import { getDb } from "@/lib/db";
import { holdsRepoWrite } from "@/tasks/task/domain/grants";
import { conversationMessages, environments, projects } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  environmentContent,
  uniqueEnvironmentName,
} from "tests/pipeline-definitions/environment/integration/environment-test-support";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

describe("repo conversations: chat config at start", () => {
  const { h, created, create, claim, statusOf } =
    createRepoConversationHarness();

  const setChatDefaults = async (chatDefaults: ChatConfigLayer | null) => {
    await getDb()
      .update(projects)
      .set({ chatDefaultsJson: chatDefaults })
      .where(eq(projects.id, h.requireSetup().projectId));
  };

  const publish = async (name: string) => {
    const { projectId, headers } = h.requireSetup();
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put({ content: environmentContent() }, { headers }),
    );
  };

  const executionConfigOf = async (taskId: string) => {
    const task = await h.loadTask(parseUuidV7(taskId));
    return await h.appContext.taskExecutionConfigRepo.load(
      parseUuidV7(task?.taskExecutionConfigId ?? ""),
    );
  };

  afterEach(async () => {
    await setChatDefaults(null);
  });

  serialTest(
    "with no chat defaults, the Task is marked with the built-in config and gets the repo-ask prompt",
    async () => {
      const chat = await created();
      const task = await h.loadTask(parseUuidV7(chat.taskId));
      expect(task?.chatConfigJson).toEqual(BUILT_IN_CHAT_CONFIG);
      expect(task?.prompt).toBe(REPO_ASK_PROMPT);
      expect((await executionConfigOf(chat.taskId))?.environment).toBeNull();
    },
  );

  serialTest("the defaults' instructions are the Task's prompt", async () => {
    await setChatDefaults({ instructions: "Answer in haiku." });
    const chat = await created();
    const task = await h.loadTask(parseUuidV7(chat.taskId));
    expect(task?.prompt).toBe("Answer in haiku.");
    expect(task?.chatConfigJson).toMatchObject({
      instructions: "Answer in haiku.",
    });
  });

  serialTest(
    "gitCredentials auto in the defaults reaches the execution config and the worker's repo",
    async () => {
      await setChatDefaults({ git: { gitCredentials: "auto" } });
      const chat = await created();
      expect((await executionConfigOf(chat.taskId))?.git).toEqual({
        mode: "readOnly",
        gitCredentials: "auto",
        baseBranch: null,
      });
      const context = await h.workerContext(
        chat.taskRunId,
        await claim(chat.taskRunId),
      );
      expect(context.runtime.repo).toMatchObject({
        mode: "readOnly",
        gitCredentials: "auto",
      });
    },
  );

  serialTest(
    "a chat with gitCredentials auto started by a member with code:write holds the repo grant",
    async () => {
      await setChatDefaults({ git: { gitCredentials: "auto" } });
      const chat = await created();
      const task = await h.appContext.taskRepo.load(parseUuidV7(chat.taskId));
      expect(holdsRepoWrite(task?.grants ?? [])).toBe(true);
    },
  );

  serialTest(
    "a chat with gitCredentials none starts read-only, without the repo grant",
    async () => {
      const chat = await created();
      const task = await h.appContext.taskRepo.load(parseUuidV7(chat.taskId));
      expect(holdsRepoWrite(task?.grants ?? [])).toBe(false);
    },
  );

  serialTest(
    "an environment in the defaults is the chat's, pinned in its worker context",
    async () => {
      const name = uniqueEnvironmentName();
      await publish(name);
      await setChatDefaults({ environment: { name } });
      const chat = await created();
      expect((await executionConfigOf(chat.taskId))?.environment).toEqual({
        kind: "named",
        name,
      });
      const context = await h.workerContext(
        chat.taskRunId,
        await claim(chat.taskRunId),
      );
      expect(context.runtime.environment).toMatchObject({
        kind: "named",
        name,
        version: 1,
      });
    },
  );

  serialTest(
    "is refused with 422 when the defaults name a deleted environment, storing nothing",
    async () => {
      const { projectId, ownerId } = h.requireSetup();
      const name = uniqueEnvironmentName();
      await publish(name);
      await setChatDefaults({ environment: { name } });
      await getDb()
        .update(environments)
        .set({ deletedAt: new Date() })
        .where(eq(environments.name, name));
      const body = `Refused ${crypto.randomUUID()}`;

      expect(await statusOf(create(body, ownerId, projectId))).toEqual({
        status: 422,
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
      });
      expect(
        await getDb()
          .select()
          .from(conversationMessages)
          .where(eq(conversationMessages.body, body)),
      ).toEqual([]);
    },
  );
});
