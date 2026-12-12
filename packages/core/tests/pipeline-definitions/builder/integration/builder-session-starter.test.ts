/**
 * Opening a builder session on a library entry (ADR 0029 decision 11): a
 * designer chat with no message and no turn, the entry's default build its
 * first draft, which Save turns on before anyone writes.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import {
  bugReproEntry,
  libraryEntryRef,
  wayfinderEntry,
} from "@scarn/sdk/library";
import { defaultLibraryBundle } from "@/pipeline-definitions/library/domain/library-bundle";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";

describe("builder sessions on library entries", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const project = () =>
    h.apiClient.api.projects({ projectId: h.requireSetup().projectId });
  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });
  const save = (sessionId: UuidV7) =>
    session(sessionId).save.post(undefined, headersFor());
  const latest = (sessionId: UuidV7) =>
    unwrapAsync(session(sessionId).drafts.latest.get(headersFor()));

  serialTest(
    "an entry opens a session with its default build as the first draft and no turn, and Save works without a message",
    async () => {
      const bundle = defaultLibraryBundle(bugReproEntry);
      const opened = await unwrapAsync(
        project().builder.conversations.post(
          { entryRef: libraryEntryRef(bugReproEntry) },
          headersFor(),
        ),
      );
      const sessionId = parseUuidV7(opened.id);

      expect(opened.messages).toEqual([]);
      expect(opened.latestRun ?? null).toBeNull();
      const chatTasks = await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.conversationId, sessionId));
      expect(chatTasks).toHaveLength(1);
      expect(
        await getDb()
          .select()
          .from(taskRuns)
          .where(eq(taskRuns.taskId, chatTasks[0]?.id ?? "")),
      ).toEqual([]);

      const drafts = (await latest(sessionId)).draft;
      expect(drafts).toMatchObject({
        number: 1,
        savedByTaskRunId: null,
        saved: false,
      });
      expect(drafts?.bundle.steps.map((step) => step.key).sort()).toEqual(
        bundle.steps.map((step) => step.key).sort(),
      );
      expect(drafts?.bundle.steps.every((step) => step.base === null)).toBe(
        true,
      );
      expect(drafts?.bundle.pipeline?.base).toBeNull();
      expect(drafts?.versions.pipeline).toMatchObject({
        key: bugReproEntry.defaultBaseKey,
        status: "draft",
      });

      const saved = await unwrapAsync(save(sessionId));
      expect(saved.pipeline).toMatchObject({ activated: true });
      expect(
        await getDb()
          .select()
          .from(conversationMessages)
          .where(eq(conversationMessages.conversationId, sessionId)),
      ).toEqual([]);

      const replied = await unwrapAsync(
        h.apiClient.api
          .conversations({ conversationId: sessionId })
          .messages.post({ body: "Make it faster." }, headersFor()),
      );
      expect(replied.latestRun?.status).toBe("queued");
    },
  );

  serialTest("an unknown entry is not found", async () => {
    const { error } = await project().builder.conversations.post(
      { entryRef: "scarn/no-such-entry" },
      headersFor(),
    );
    expect(error?.status).toBe(404);
  });

  serialTest("an entry the builder can't hold is refused", async () => {
    const { error } = await project().builder.conversations.post(
      { entryRef: libraryEntryRef(wayfinderEntry) },
      headersFor(),
    );
    expect(error?.status).toBe(422);
  });
});
