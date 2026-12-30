/**
 * DB-backed coverage for a chat's concurrency and timeout (decisions 7 and
 * 8 of `docs/plans/explicit-chats.md`): the project's chat defaults are
 * saved with `saveProjectChatDefaults`, which syncs the project's `chat`
 * group, and chats started through the API join it.
 */
import { afterEach, describe, expect } from "bun:test";
import { count, eq } from "drizzle-orm";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { saveProjectChatDefaults } from "@/conversations/chat-config/application/save-project-chat-defaults";
import type { ChatConfigLayer } from "@/conversations/chat-config/contracts/chat-config";
import { CONCURRENCY_GROUP_FULL } from "@/tasks/task/application/task-group";
import { getDb } from "@/lib/db";
import {
  concurrencyGroups,
  conversations,
  taskConcurrencyGroups,
  tasks,
} from "@/lib/db/schema";
import { Result } from "@/lib/result";
import { serialTest, unwrapAsync } from "tests/utils";
import { groupRowOf } from "tests/pipeline-definitions/concurrency-group/integration/concurrency-group-test-support";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

describe("repo conversations: concurrency and timeout", () => {
  let currentTime = new Date("2026-01-01T12:00:00.000Z");
  const { h, create, created, claim, answer, cancel, reply, statusOf } =
    createRepoConversationHarness({
      timeProvider: {
        now: () => currentTime,
        nowIso: () => currentTime.toISOString(),
      },
    });

  const save = async (chatDefaults: ChatConfigLayer | null) =>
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

  const conversationCount = async () => {
    const [row] = await getDb()
      .select({ n: count() })
      .from(conversations)
      .where(eq(conversations.projectId, h.requireSetup().projectId));
    return row?.n ?? 0;
  };

  const putNamedGroup = async (
    key: string,
    body: { per: "workItem" | "project"; max: number; waiting: number },
  ) => {
    const { projectId, headers } = h.requireSetup();
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .put(body, { headers }),
    );
  };

  const groupsOfTask = async (taskId: string) =>
    (
      await getDb()
        .select({ kind: concurrencyGroups.kind, name: concurrencyGroups.name })
        .from(taskConcurrencyGroups)
        .innerJoin(
          concurrencyGroups,
          eq(concurrencyGroups.id, taskConcurrencyGroups.concurrencyGroupId),
        )
        .where(eq(taskConcurrencyGroups.taskId, taskId))
    ).sort((a, b) => a.name.localeCompare(b.name));

  const statusOfTask = async (taskId: string) =>
    (await h.loadTask(parseUuidV7(taskId)))?.status;

  /** Ends every live chat Task so the next test starts with an empty group. */
  afterEach(async () => {
    const live = await getDb()
      .select({ id: tasks.id, status: tasks.status })
      .from(tasks)
      .where(eq(tasks.projectId, h.requireSetup().projectId));
    for (const task of live) {
      if (!["succeeded", "failed", "cancelled"].includes(task.status)) {
        await cancel(task.id);
      }
    }
    await save(null);
  });

  serialTest(
    "saving an own limit syncs the project's chat group, and removing it deletes the group",
    async () => {
      const { projectId } = h.requireSetup();
      await save({
        concurrency: { limit: { max: 2, waiting: 3 }, group: null },
      });
      const row = await groupRowOf(projectId, "chat", "project");
      expect(row).toMatchObject({
        per: "project",
        max: 2,
        waiting: 3,
        deletedAt: null,
      });

      await save({ instructions: "Be brief." });
      expect(
        (await groupRowOf(projectId, "chat", "project")).deletedAt,
      ).not.toBeNull();
    },
  );

  serialTest(
    "max 1, waiting 0: a second chat is refused with 409 and nothing is stored",
    async () => {
      await save({
        concurrency: { limit: { max: 1, waiting: 0 }, group: null },
      });
      const first = await created();
      expect(await groupsOfTask(first.taskId)).toEqual([
        { kind: "chat", name: "project" },
      ]);
      const before = await conversationCount();

      const refused = await h.apiClient.api
        .projects({ projectId: h.requireSetup().projectId })
        .conversations.post(
          { body: "Me too?" },
          { headers: h.requireSetup().headers },
        );

      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: CONCURRENCY_GROUP_FULL,
        meta: {
          group: { kind: "chat", name: "project", scope: null },
          heldBy: [first.taskId],
        },
      });
      expect(await conversationCount()).toBe(before);
    },
  );

  serialTest(
    "waiting 1: a second chat waits and starts when the first ends",
    async () => {
      await save({
        concurrency: { limit: { max: 1, waiting: 1 }, group: null },
      });
      const first = await created();
      const { projectId, headers } = h.requireSetup();
      const second = await unwrapAsync(
        h.apiClient.api
          .projects({ projectId })
          .conversations.post({ body: "Me too?" }, { headers }),
      );
      if (!second.taskId) throw new Error("Expected the second chat's Task");
      expect(await statusOfTask(second.taskId)).toBe(
        "waiting_for_concurrency_slot",
      );
      expect(second.latestRun ?? null).toBeNull();

      await answer(first.taskRunId, "Checkout lives in src/checkout.");

      expect(await statusOfTask(second.taskId)).toBe("queued");
    },
  );

  serialTest("a follow-up joins the same groups", async () => {
    const key = `chat-${crypto.randomUUID().slice(0, 8)}`;
    await putNamedGroup(key, { per: "project", max: 5, waiting: 0 });
    await save({ concurrency: { limit: { max: 3, waiting: 0 }, group: key } });
    const chat = await created();
    await answer(chat.taskRunId, "It's in src/checkout.");

    expect(
      (await reply(parseUuidV7(chat.conversationId), "And tests?")).status,
    ).toBe(200);

    const [followUp] = await getDb()
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.previousTaskId, chat.taskId));
    if (!followUp) throw new Error("Expected a follow-up Task");
    const expected = [
      { kind: "named" as const, name: key },
      { kind: "chat" as const, name: "project" },
    ].sort((a, b) => a.name.localeCompare(b.name));
    expect(await groupsOfTask(chat.taskId)).toEqual(expected);
    expect(await groupsOfTask(followUp.id)).toEqual(expected);
  });

  serialTest("saving a per: workItem group is refused", async () => {
    const key = `chat-${crypto.randomUUID().slice(0, 8)}`;
    await putNamedGroup(key, { per: "workItem", max: 1, waiting: 0 });

    expect(
      await statusOf(save({ concurrency: { limit: null, group: key } })),
    ).toEqual({ status: 422, code: "CONCURRENCY_GROUP_NEEDS_WORK_ITEM" });
    const project = await h.appContext.projectRepo.load(
      h.requireSetup().projectId,
    );
    expect(project?.chatDefaults).toBeNull();
  });

  serialTest(
    "deleting a named group the chat defaults name is refused",
    async () => {
      const key = `chat-${crypto.randomUUID().slice(0, 8)}`;
      await putNamedGroup(key, { per: "project", max: 1, waiting: 0 });
      await save({ concurrency: { limit: null, group: key } });
      const { projectId, headers } = h.requireSetup();

      const refused = await h.apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .delete(undefined, { headers });

      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { name: key, chatConfigs: ["project"] },
      });
    },
  );

  serialTest(
    "timeoutSeconds is each run's execution timeout, and a run past it times out",
    async () => {
      await save({ timeoutSeconds: 1 });
      const chat = await create();
      expect(
        (await h.loadTask(parseUuidV7(chat.taskId)))?.executionTimeoutSeconds,
      ).toBe(1);

      const claimToken = await claim(chat.taskRunId);
      currentTime = new Date(currentTime.getTime() + 2_000);
      const timedOut = await unwrapAsync(
        h.apiClient.api["task-runs"]({
          taskRunId: chat.taskRunId,
        }).heartbeat.put(
          { claimToken, leaseDurationSeconds: 30 },
          { headers: h.requireSetup().headers },
        ),
      );

      expect(timedOut.status).toBe("timeout");
    },
  );
});
