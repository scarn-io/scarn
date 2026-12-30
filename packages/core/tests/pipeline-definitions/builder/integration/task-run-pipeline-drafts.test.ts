/**
 * `POST /task-runs/:taskRunId/pipeline-drafts` (decision 13 of
 * `docs/plans/pipeline-builder.md`): a chat's agent saves a builder bundle
 * as drafts of its chat's builder session under the `pipelineDraft:create`
 * grant, which also needs the claiming user's `pipelines:write`.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { pipelineGraphVersions, taskRuns, tasks } from "@/lib/db/schema";
import type { AnyJsonObject } from "@/common/contracts/json";
import type { Grant } from "@/tasks/task/contracts/grants";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

const PIPELINE_DRAFT_GRANT: Grant = {
  resource: "pipelineDraft",
  action: "create",
  scope: "project",
};

const shortKey = (name: string) => `${name}_${crypto.randomUUID().slice(0, 8)}`;

const agentStep = (key: string) => ({
  key,
  name: "Builder step",
  description: "Step saved by the agent",
  prompt: "Return a result payload.",
  version: 1,
  kind: "user_defined" as const,
  inputSchemaJson: { type: "object" },
  resultSchemaJson: { type: "object" },
  errors: [],
  retry: [],
  grants: [],
  maxTurns: null,
  grantRequests: false,
  status: "active" as const,
  base: null,
});

const newBundle = () => {
  const stepKey = shortKey("step");
  const pipelineKey = shortKey("pipeline");
  return {
    pipelineKey,
    bundle: {
      steps: [agentStep(stepKey)],
      pipeline: {
        base: null,
        document: singleStepPipelineDocument(
          pipelineKey,
          stepKey,
        ) as unknown as AnyJsonObject,
      },
    },
  };
};

describe("task run pipeline drafts", () => {
  const { h, created, claim, member } = createRepoConversationHarness();

  /** A repo chat (no designer feature) whose Task holds `grants`, its run claimed. */
  const claimedChat = async (grants: Grant[]) => {
    const chat = await created();
    await getDb()
      .update(tasks)
      .set({ grants })
      .where(eq(tasks.id, chat.taskId));
    const claimToken = await claim(chat.taskRunId);
    return { ...chat, claimToken };
  };

  const saveDrafts = (
    taskRunId: string,
    claimToken: string,
    bundle: ReturnType<typeof newBundle>["bundle"],
  ) =>
    h.apiClient.api["task-runs"]({ taskRunId })["pipeline-drafts"].post(
      { claimToken, ...bundle },
      { headers: h.requireSetup().headers },
    );

  const errorCode = (error: { value: unknown } | null) =>
    (error?.value as { code?: string } | undefined)?.code;

  serialTest(
    "a repo chat holding the grant saves drafts under its conversation, recorded as saved by the run, with warnings",
    async () => {
      const chat = await claimedChat([PIPELINE_DRAFT_GRANT]);
      const { bundle, pipelineKey } = newBundle();

      const saved = await unwrapAsync(
        saveDrafts(chat.taskRunId, chat.claimToken, bundle),
      );

      expect(saved.steps).toMatchObject([{ status: "draft", saved: true }]);
      expect(saved.pipeline).toMatchObject({
        key: pipelineKey,
        status: "draft",
        version: 1,
        base: null,
        saved: true,
      });
      expect(saved.warnings).toHaveLength(1);
      expect(saved.warnings[0]).toContain("has side effects");
      const [version] = await getDb()
        .select({
          builderSessionId: pipelineGraphVersions.builderSessionId,
          savedByTaskRunId: pipelineGraphVersions.savedByTaskRunId,
        })
        .from(pipelineGraphVersions)
        .where(eq(pipelineGraphVersions.id, saved.pipeline?.versionId ?? ""));
      expect(version).toEqual({
        builderSessionId: chat.conversationId,
        savedByTaskRunId: chat.taskRunId,
      });

      const again = await unwrapAsync(
        saveDrafts(chat.taskRunId, chat.claimToken, bundle),
      );
      expect(again.pipeline?.saved).toBe(false);
    },
  );

  serialTest(
    "a Task without the grant is refused with 403, and nothing is saved",
    async () => {
      const chat = await claimedChat([]);
      const { bundle } = newBundle();

      const { error } = await saveDrafts(
        chat.taskRunId,
        chat.claimToken,
        bundle,
      );

      expect(error?.status).toBe(403);
      expect(errorCode(error)).toBe("PIPELINE_DRAFT_GRANT_MISSING");
      expect(
        await getDb()
          .select({ id: pipelineGraphVersions.id })
          .from(pipelineGraphVersions)
          .where(
            eq(pipelineGraphVersions.builderSessionId, chat.conversationId),
          ),
      ).toEqual([]);
    },
  );

  serialTest(
    "a claiming user without pipelines:write is refused with 403",
    async () => {
      const chat = await claimedChat([PIPELINE_DRAFT_GRANT]);
      const writer = await member("write");
      await getDb()
        .update(taskRuns)
        .set({ claimedByUserId: writer })
        .where(eq(taskRuns.id, chat.taskRunId));

      const { error } = await saveDrafts(
        chat.taskRunId,
        chat.claimToken,
        newBundle().bundle,
      );

      expect(error?.status).toBe(403);
      expect(errorCode(error)).toBe("PROJECT_FORBIDDEN");
    },
  );

  serialTest("a run that isn't in a chat is refused with 422", async () => {
    const workItemId = await h.seedItem();
    const { taskId, taskRunId } = await h.startTask(workItemId);
    await getDb()
      .update(tasks)
      .set({ grants: [PIPELINE_DRAFT_GRANT] })
      .where(eq(tasks.id, taskId));
    const claimToken = await h.claim(workItemId, taskRunId);

    const { error } = await saveDrafts(
      taskRunId,
      claimToken,
      newBundle().bundle,
    );

    expect(error?.status).toBe(422);
    expect(errorCode(error)).toBe("PIPELINE_DRAFT_NO_CONVERSATION");
  });

  serialTest(
    "a key clash comes back as a 409 with its kind and key",
    async () => {
      const chat = await claimedChat([PIPELINE_DRAFT_GRANT]);
      const { bundle, pipelineKey } = newBundle();
      await unwrapAsync(saveDrafts(chat.taskRunId, chat.claimToken, bundle));
      const { projectId, headers } = h.requireSetup();
      const sessionId = chat.conversationId;
      await getDb()
        .update(tasks)
        .set({ chatConfigJson: await designerConfigOf(chat.taskId) })
        .where(eq(tasks.id, chat.taskId));
      await unwrapAsync(
        h.apiClient.api
          .projects({ projectId })
          .builder.sessions({ sessionId })
          .save.post(undefined, { headers }),
      );

      const other = await claimedChat([PIPELINE_DRAFT_GRANT]);
      const { error } = await saveDrafts(other.taskRunId, other.claimToken, {
        ...bundle,
        pipeline: {
          base: null,
          document: { ...bundle.pipeline.document, title: "Changed" },
        },
      });

      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "BUILDER_BUNDLE_PIPELINE_EXISTS",
        meta: { kind: "pipeline", key: pipelineKey },
      });
    },
  );

  /** The Task's stored chat config with `features.designer` on, so Save accepts its session. */
  const designerConfigOf = async (taskId: string) => {
    const [row] = await getDb()
      .select({ chatConfig: tasks.chatConfigJson })
      .from(tasks)
      .where(eq(tasks.id, taskId));
    const config = row?.chatConfig as
      { features: Record<string, unknown> } | null | undefined;
    if (!config) {
      throw new Error("Expected the chat's Task to have a chat config");
    }
    return { ...config, features: { ...config.features, designer: true } };
  };
});
