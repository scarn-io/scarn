/**
 * A designer chat saves drafts (Phase 14 of `docs/plans/pipeline-builder.md`,
 * decisions 12 and 14): its config grants `pipelineDraft:create`, so every
 * turn's Task holds it and its worker context hands it to the plugin, and
 * drafts its runs save land in the builder session the conversation is.
 */
import { describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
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

const newBundle = () => {
  const stepKey = shortKey("step");
  const pipelineKey = shortKey("pipeline");
  return {
    stepKey,
    pipelineKey,
    bundle: {
      steps: [
        {
          key: stepKey,
          name: "Designer step",
          description: "Step drafted by the designer",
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
        },
      ],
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

describe("designer chat drafts", () => {
  const { h, headersFor, claim, latestOf, reply } =
    createRepoConversationHarness();

  const open = async (body: string) => {
    const detail = await unwrapAsync(
      h.apiClient.api
        .projects({ projectId: h.requireSetup().projectId })
        .builder.conversations.post({ body }, headersFor()),
    );
    if (!detail.taskId || !detail.latestRun) {
      throw new Error("Expected a designer chat with its Task and first run");
    }
    return {
      sessionId: detail.id,
      taskId: parseUuidV7(detail.taskId),
      taskRunId: detail.latestRun.id,
    };
  };

  const latestDrafts = (sessionId: UuidV7) =>
    unwrapAsync(
      h.apiClient.api
        .projects({ projectId: h.requireSetup().projectId })
        .builder.sessions({ sessionId })
        .drafts.latest.get(headersFor()),
    );

  serialTest(
    "every turn's Task holds pipelineDraft:create, its worker context carries it, and its drafts land in the session",
    async () => {
      const chat = await open("Design me a triage pipeline.");

      expect((await h.loadTask(chat.taskId))?.grants).toEqual([
        PIPELINE_DRAFT_GRANT,
      ]);
      const claimToken = await claim(chat.taskRunId);
      const context = await h.workerContext(chat.taskRunId, claimToken);
      expect(context.task.grants).toEqual([PIPELINE_DRAFT_GRANT]);

      const { bundle, stepKey, pipelineKey } = newBundle();
      await unwrapAsync(
        h.apiClient.api["task-runs"]({ taskRunId: chat.taskRunId })[
          "pipeline-drafts"
        ].post(
          { claimToken, ...bundle },
          { headers: h.requireSetup().headers },
        ),
      );
      const drafts = (await latestDrafts(chat.sessionId)).draft;
      expect(drafts?.versions.steps.map((step) => step.key)).toEqual([stepKey]);
      expect(drafts?.versions.pipeline).toMatchObject({
        key: pipelineKey,
        status: "draft",
      });

      await unwrapAsync(
        h.apiClient.api["task-runs"]({ taskRunId: chat.taskRunId }).yields.post(
          { claimToken, message: "Here is a first draft." },
          { headers: h.requireSetup().headers },
        ),
      );
      expect(await reply(chat.sessionId, "Add a review step.")).toEqual({
        status: 200,
        code: null,
      });
      const followUp = await latestOf(chat.sessionId);
      expect(followUp.taskId).not.toBe(chat.taskId);
      expect(followUp.task.grants).toEqual([PIPELINE_DRAFT_GRANT]);
      const followUpContext = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );
      expect(followUpContext.task.grants).toEqual([PIPELINE_DRAFT_GRANT]);
    },
  );
});
