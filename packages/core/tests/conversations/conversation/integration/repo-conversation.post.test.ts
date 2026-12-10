import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { membershipsOf } from "tests/tasks/task/integration/concurrency-group-test-support";
import { tasksOfConversation } from "../conversation-tasks-test-support";
import { createRepoConversationHarness } from "../repo-conversation-test-support";

describe("POST /projects/:projectId/conversations", () => {
  const { h, created, member, headersFor, publishEnvironment } =
    createRepoConversationHarness();

  /** Posts `body` as is, including fields the contract refuses. */
  const post = async (
    body: Record<string, unknown>,
    actorId?: Parameters<typeof headersFor>[0],
  ) =>
    await h.apiClient.api
      .projects({ projectId: h.requireSetup().projectId })
      .conversations.post(body as { body: string }, headersFor(actorId));

  serialTest("returns 201 with the chat's detail", async () => {
    const { ownerId } = h.requireSetup();

    const response = await post({ body: "Where is auth handled?" });

    expect(response.status).toBe(201);
    expect(response.data).toMatchObject({
      workItemId: null,
      status: "queued",
      messages: [{ authorKind: "person", body: "Where is auth handled?" }],
      creator: { userId: ownerId },
      context: { kind: "project_repo", commit: null },
      state: "queued",
      latestRun: { status: "queued", turn: 1, attempt: 1 },
      error: null,
      capabilities: {
        canReply: true,
        canRetry: true,
        canEnd: true,
        canDelete: true,
      },
    });
  });

  serialTest("the chat's Task joins no concurrency group", async () => {
    const { taskId } = await created("Which groups?");

    expect(await membershipsOf(taskId)).toEqual([]);
  });

  serialTest(
    "refuses a branch, commit, grants or work item with 422 naming the field",
    async () => {
      const extras: [string, string | string[]][] = [
        ["branch", "main"],
        ["commit", "a".repeat(40)],
        ["grants", []],
        ["workItemId", "01900000-0000-7000-8000-000000000000"],
      ];
      for (const [field, value] of extras) {
        const { error } = await post({ body: "Anything?", [field]: value });
        expect(error?.status).toBe(422);
        expect(JSON.stringify(error?.value)).toContain(field);
      }
    },
  );

  serialTest("refuses an empty question with 422", async () => {
    expect((await post({ body: "" })).error?.status).toBe(422);
    expect((await post({})).error?.status).toBe(422);
  });

  serialTest("returns 403 without executions:write", async () => {
    const reader = await member("read");
    const { error } = await post({ body: "Can I ask?" }, reader);
    expect(error?.status).toBe(403);
  });

  serialTest("returns 422 when the project has no repo", async () => {
    const { headers } = h.requireSetup();
    const repoless = await unwrapAsync(
      h.apiClient.api.projects.post(
        {
          name: `Repoless ${crypto.randomUUID()}`,
          description: "No repo",
          gitUrl: "https://github.com/example/repoless.git",
        },
        { headers },
      ),
    );
    await getDb()
      .update(projects)
      .set({ gitUrl: "" })
      .where(eq(projects.id, parseUuidV7(repoless.id)));

    const { error } = await h.apiClient.api
      .projects({ projectId: parseUuidV7(repoless.id) })
      .conversations.post({ body: "Anything?" }, { headers });

    expect(error?.status).toBe(422);
  });

  serialTest("accepts an optional named environment override", async () => {
    const name = await publishEnvironment();
    const withName = await post({
      body: "Here?",
      overrides: { environment: { name } },
    });
    expect(withName.status).toBe(201);
    const withNull = await post({
      body: "Here?",
      overrides: { environment: null },
    });
    expect(withNull.status).toBe(201);
  });

  serialTest(
    "refuses an empty environment name or extra environment fields with 422",
    async () => {
      expect(
        (
          await post({
            body: "Here?",
            overrides: { environment: { name: "" } },
          })
        ).error?.status,
      ).toBe(422);
      const name = await publishEnvironment();
      const { error } = await post({
        body: "Here?",
        overrides: { environment: { name, extraConnectors: [] } },
      });
      expect(error?.status).toBe(422);
      expect(JSON.stringify(error?.value)).toContain("extraConnectors");
    },
  );

  serialTest("a created chat can be read back", async () => {
    const chat = await created("Read me back");
    expect(chat.detail.messages.map((each) => each.body)).toEqual([
      "Read me back",
    ]);
  });
});

describe("POST /conversations/:conversationId/messages on a chat", () => {
  const { h, created, answer, claim, fail, end, reply, latestOf } =
    createRepoConversationHarness();

  serialTest("starts a follow-up on a failed chat", async () => {
    const chat = await created();
    await fail(chat.taskRunId);
    const conversationId = parseUuidV7(chat.conversationId);

    expect(await reply(conversationId, "Hello?")).toEqual({
      status: 200,
      code: null,
    });
    expect(
      (await tasksOfConversation(conversationId)).map((task) => task.status),
    ).toEqual(["failed", "queued"]);
  });

  serialTest("starts a follow-up on an ended chat", async () => {
    const chat = await created();
    await end(chat.conversationId);
    const conversationId = parseUuidV7(chat.conversationId);

    expect(await reply(conversationId, "Hello?")).toEqual({
      status: 200,
      code: null,
    });
    expect(
      (await tasksOfConversation(conversationId)).map((task) => task.status),
    ).toEqual(["cancelled", "queued"]);
  });

  serialTest("keeps a reply while the agent holds the floor", async () => {
    const chat = await created();
    await answer(chat.taskRunId, "An answer.");
    const conversationId = parseUuidV7(chat.conversationId);
    expect((await reply(conversationId, "Follow-up?")).status).toBe(200);
    const { taskRunId } = await latestOf(chat.conversationId);
    await h.workerContext(taskRunId, await claim(taskRunId));

    expect(await reply(conversationId, "Not too late?")).toEqual({
      status: 200,
      code: null,
    });
  });

  serialTest("returns the chat with its state", async () => {
    const chat = await created();
    await answer(chat.taskRunId, "An answer.");

    const { data } = await h
      .conversationRoutes(parseUuidV7(chat.conversationId))
      .messages.post({ body: "Thanks" }, { headers: h.requireSetup().headers });

    expect(data).toMatchObject({
      taskId: (await latestOf(chat.conversationId)).taskId,
      state: "queued",
      latestRun: { turn: 1, attempt: 1 },
    });
    expect(data?.taskId).not.toBe(chat.taskId);
  });
});

describe("POST /conversations/:conversationId/retry", () => {
  const { h, created, claim, fail, end, member, retryChat, runsOf } =
    createRepoConversationHarness();

  serialTest("retries a failed chat and returns it retry-queued", async () => {
    const chat = await created();
    await fail(chat.taskRunId);

    const retried = await unwrapAsync(
      retryChat(chat.conversationId, chat.taskRunId),
    );

    expect(retried).toMatchObject({
      state: "retry_queued",
      latestRun: { status: "queued", turn: 1, attempt: 2 },
    });
    expect(retried.latestRun?.id).not.toBe(chat.taskRunId);
  });

  serialTest("a stale expectedLatestRunId is 409", async () => {
    const chat = await created();
    await fail(chat.taskRunId);

    const { error } = await retryChat(chat.conversationId, null);

    expect(error?.status).toBe(409);
    expect(await runsOf(chat.taskId)).toHaveLength(1);
  });

  serialTest("two concurrent retries produce one new run", async () => {
    const chat = await created();
    await fail(chat.taskRunId);

    const outcomes = await Promise.all([
      retryChat(chat.conversationId, chat.taskRunId),
      retryChat(chat.conversationId, chat.taskRunId),
    ]);

    expect(outcomes.map((each) => each.error?.status ?? 200).sort()).toEqual([
      200, 409,
    ]);
    expect(await runsOf(chat.taskId)).toHaveLength(2);
  });

  serialTest(
    "retries a stopped chat's Task like POST /tasks/:taskId/retry",
    async () => {
      const chat = await created();
      await end(chat.conversationId);

      const retried = await unwrapAsync(
        retryChat(chat.conversationId, chat.taskRunId),
      );

      expect(retried.latestRun).toMatchObject({ turn: 1, attempt: 2 });
      expect(await runsOf(chat.taskId)).toHaveLength(2);
    },
  );

  serialTest("a succeeded Task isn't retried", async () => {
    const chat = await created();
    await h.completeRun(chat.taskRunId, await claim(chat.taskRunId), {
      status: "succeeded",
      resultJson: { summary: "Checkout posts to /orders." },
    });

    const { error } = await retryChat(chat.conversationId, chat.taskRunId);

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "TASK_NOT_RETRYABLE" });
    expect(await runsOf(chat.taskId)).toHaveLength(1);
  });

  serialTest("needs executions:write", async () => {
    const chat = await created();
    await fail(chat.taskRunId);
    const reader = await member("read");

    const { error } = await retryChat(
      chat.conversationId,
      chat.taskRunId,
      reader,
    );

    expect(error?.status).toBe(403);
  });

  serialTest("retries a grilling's latest Task too", async () => {
    const grilling = await h.handedOver("conversation");

    const { error } = await retryChat(
      grilling.conversationId,
      grilling.taskRunId,
    );

    expect(error?.value).toMatchObject({ code: "TASK_NOT_RETRYABLE" });
  });
});
