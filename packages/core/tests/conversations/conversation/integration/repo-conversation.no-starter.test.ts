import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectIntegrations, tasks } from "@/lib/db/schema";
import { serialTest } from "tests/utils";
import { createRepoConversationHarness } from "../repo-conversation-test-support";

/** Decision 13 of `docs/plans/explicit-chats.md`: a chat an integration started. */
describe("a chat with no starting user", () => {
  const { h, created, member, detailAs, remove } =
    createRepoConversationHarness();

  const seedIntegration = async (projectId: UuidV7): Promise<UuidV7> => {
    const id = createUuidV7();
    await getDb()
      .insert(projectIntegrations)
      .values({
        id,
        projectId,
        kind: "github_token",
        installationId: null,
        externalScopeJson: { repos: [] },
        schemaVersion: 1,
      });
    return id;
  };

  /** A chat whose Task an integration started, not a person. */
  const integrationChat = async () => {
    const chat = await created();
    const integrationId = await seedIntegration(h.requireSetup().projectId);
    await getDb()
      .update(tasks)
      .set({ startedByUserId: null, startedByIntegrationId: integrationId })
      .where(eq(tasks.id, chat.taskId));
    return chat;
  };

  serialTest("a member with executions:read can read it", async () => {
    const chat = await integrationChat();
    const reader = await member("read");

    const detail = await detailAs(chat.conversationId, reader);

    expect(detail.error).toBeNull();
    expect(detail.data?.creator).toBeNull();
    expect(detail.data?.capabilities).toMatchObject({
      canEnd: false,
      canDelete: false,
    });
  });

  serialTest("a member without executions:write can't manage it", async () => {
    const chat = await integrationChat();
    const reader = await member("read");

    const removed = await remove(chat.conversationId, reader);

    expect(removed.ok ? null : removed.error.status).toBe(403);
    expect((await detailAs(chat.conversationId)).error).toBeNull();
  });

  serialTest("a member with executions:write can manage it", async () => {
    const chat = await integrationChat();
    const writer = await member("write");

    expect(
      (await detailAs(chat.conversationId, writer)).data?.capabilities,
    ).toMatchObject({ canEnd: true, canDelete: true });
    expect((await remove(chat.conversationId, writer)).ok).toBe(true);
    expect((await detailAs(chat.conversationId)).error?.status).toBe(404);
  });
});
