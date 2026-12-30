/**
 * DB-backed coverage for a chat's branches (decision 6 of
 * `docs/plans/explicit-chats.md`): the branch and commit a chat run reports
 * at its end, where its follow-up starts, and the chat config's base branch
 * on a first turn.
 */
import { afterEach, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import type { ChatConfigLayer } from "@/conversations/chat-config/contracts/chat-config";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

const PINNED = "a".repeat(40);
const HEAD = "b".repeat(40);

describe("repo conversations: branches", () => {
  const { h, created, claim, pinBaseCommit, runsOf, latestOf, reply } =
    createRepoConversationHarness();

  const setChatDefaults = async (chatDefaults: ChatConfigLayer | null) => {
    await getDb()
      .update(projects)
      .set({ chatDefaultsJson: chatDefaults })
      .where(eq(projects.id, h.requireSetup().projectId));
  };

  afterEach(async () => {
    await setChatDefaults(null);
  });

  /** Claims the chat's first run, pins it to `main` at PINNED, and yields with `report`. */
  const answerReporting = async (
    taskRunId: string,
    report: { workBranch?: string; headCommit?: string },
  ) => {
    const claimToken = await claim(taskRunId);
    await h.workerContext(taskRunId, claimToken);
    await pinBaseCommit(taskRunId, claimToken, PINNED, "main");
    await unwrapAsync(
      h.apiClient.api["task-runs"]({ taskRunId }).yields.post(
        { claimToken, message: "Pushed it.", ...report },
        { headers: h.requireSetup().headers },
      ),
    );
  };

  serialTest(
    "a chat run's reported branch and commit are stored, keeping the commit it started from",
    async () => {
      const chat = await created();
      await answerReporting(chat.taskRunId, {
        workBranch: "feat/a",
        headCommit: HEAD,
      });

      expect((await runsOf(chat.taskId))[0]).toMatchObject({
        workBranch: "feat/a",
        headCommit: HEAD,
        baseBranch: "main",
        baseCommit: PINNED,
      });
    },
  );

  serialTest(
    "a completion stores the report too; a headCommit without a workBranch is dropped",
    async () => {
      const chat = await created();
      const claimToken = await claim(chat.taskRunId);
      await unwrapAsync(
        h.apiClient.api["task-runs"]({
          taskRunId: chat.taskRunId,
        }).completions.post(
          {
            claimToken,
            status: "succeeded",
            resultJson: null,
            errorJson: null,
            headCommit: HEAD,
          },
          { headers: h.requireSetup().headers },
        ),
      );

      expect((await runsOf(chat.taskId))[0]).toMatchObject({
        workBranch: null,
        headCommit: null,
      });
    },
  );

  serialTest(
    "a step Task's run stores its work branch but ignores a reported headCommit",
    async () => {
      const workItemId = await h.seedItem();
      const { taskId, taskRunId } = await h.startTask(workItemId);
      const claimToken = await h.claim(workItemId, taskRunId);
      await unwrapAsync(
        h.apiClient.api["task-runs"]({ taskRunId }).completions.post(
          {
            claimToken,
            status: "failed",
            resultJson: null,
            errorJson: { name: "Boom", message: "boom" },
            workBranch: "scarn/step",
            headCommit: HEAD,
          },
          { headers: h.requireSetup().headers },
        ),
      );

      expect((await runsOf(taskId))[0]).toMatchObject({
        workBranch: "scarn/step",
        headCommit: null,
      });
    },
  );

  serialTest(
    "a follow-up of a chat that reported feat/a starts on feat/a at its commit",
    async () => {
      await setChatDefaults({ git: { gitCredentials: "auto" } });
      const chat = await created();
      await answerReporting(chat.taskRunId, {
        workBranch: "feat/a",
        headCommit: HEAD,
      });
      await reply(parseUuidV7(chat.conversationId), "Now add a test.");
      const followUp = await latestOf(chat.conversationId);

      const context = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );

      expect(followUp.run).toMatchObject({
        baseBranch: "feat/a",
        baseCommit: HEAD,
      });
      expect(context.baseWorkBranch).toBe("feat/a");
      expect(context.baseCommit).toBe(HEAD);
      expect(context.agentPrompt.promptText).toContain(
        "To change code, create a feature branch, commit and push it.",
      );
    },
  );

  serialTest(
    "a follow-up of a chat that reported nothing stays on its base branch and commit",
    async () => {
      const chat = await created();
      await answerReporting(chat.taskRunId, {});
      await reply(parseUuidV7(chat.conversationId), "Which file?");
      const followUp = await latestOf(chat.conversationId);

      const context = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );

      expect(context.baseWorkBranch).toBe("main");
      expect(context.baseCommit).toBe(PINNED);
    },
  );

  serialTest(
    "a first turn checks out the chat config's base branch",
    async () => {
      await setChatDefaults({ git: { baseBranch: "develop" } });
      const chat = await created();

      const context = await h.workerContext(
        chat.taskRunId,
        await claim(chat.taskRunId),
      );

      expect(context.baseWorkBranch).toBe("develop");
      expect(context.runtime.repo).toMatchObject({ baseBranch: "develop" });
      expect(context.baseCommit).toBeNull();
      expect(context.agentPrompt.promptText).toContain("branch develop,");
    },
  );
});
