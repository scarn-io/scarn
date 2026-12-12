/**
 * A builder session's draft history (ADR 0029 decision 21, Phase 15 of
 * `docs/plans/pipeline-builder.md`): each save that changes the bundle is
 * the next numbered draft, the latest carries its whole bundle and whether
 * Save made it the saved state, any draft can be read back, and Restore
 * (posting an older draft's bundle) adds a draft without rewriting history.
 */
import { describe, expect } from "bun:test";
import type { z } from "zod";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@/common/contracts/json";
import { getDb } from "@/lib/db";
import { machines } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import type { saveBuilderDraftsBodySchema } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

type SaveBuilderDraftsBody = z.input<typeof saveBuilderDraftsBodySchema>;

const required = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error("Expected a value");
  return value;
};

const shortKey = (name: string) => `${name}_${crypto.randomUUID().slice(0, 8)}`;

const agentStep = (key: string, prompt: string, base: number | null) => ({
  key,
  name: "Builder step",
  description: "Step saved by a builder bundle",
  prompt,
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
  base,
});

const newBundle = (prompt = "Return a result payload.") => {
  const stepKey = shortKey("step");
  const pipelineKey = shortKey("pipeline");
  const withPrompt = (next: string, base: number | null = null) => ({
    steps: [agentStep(stepKey, next, base)],
    pipeline: {
      base,
      document: singleStepPipelineDocument(
        pipelineKey,
        stepKey,
      ) as unknown as AnyJsonObject,
    },
    automation: null,
  });
  return { stepKey, pipelineKey, bundle: withPrompt(prompt), withPrompt };
};

describe("builder draft history", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const project = () =>
    h.apiClient.api.projects({ projectId: h.requireSetup().projectId });

  const open = async () => {
    const detail = await unwrapAsync(
      project().builder.conversations.post(
        { body: "Design me a pipeline." },
        headersFor(),
      ),
    );
    if (!detail.latestRun) {
      throw new Error("Expected a designer chat with its first run");
    }
    return { sessionId: parseUuidV7(detail.id), taskRunId: detail.latestRun.id };
  };

  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });

  const draft = (sessionId: UuidV7, bundle: SaveBuilderDraftsBody) =>
    unwrapAsync(session(sessionId).drafts.post(bundle, headersFor()));

  const latest = async (sessionId: UuidV7) =>
    (await unwrapAsync(session(sessionId).drafts.latest.get(headersFor())))
      .draft;

  const list = (sessionId: UuidV7) =>
    unwrapAsync(session(sessionId).drafts.get(headersFor()));

  const byNumber = (sessionId: UuidV7, number: number) =>
    unwrapAsync(
      session(sessionId).drafts({ number: String(number) }).get(headersFor()),
    );

  serialTest(
    "a library entry's bundle is draft 1, the same content adds none, each change adds one",
    async () => {
      const opened = await unwrapAsync(
        project().builder.conversations.post(
          { entryRef: "scarn/bug-repro" },
          headersFor(),
        ),
      );
      const sessionId = parseUuidV7(opened.id);
      const first = await latest(sessionId);
      expect(first).toMatchObject({ number: 1, savedByTaskRunId: null });
      if (!first) throw new Error("Expected the entry's draft");

      await draft(sessionId, first.bundle);
      expect((await list(sessionId)).map((each) => each.number)).toEqual([1]);

      const { bundle, withPrompt } = newBundle();
      await draft(sessionId, bundle);
      await draft(sessionId, bundle);
      await draft(sessionId, withPrompt("Do it differently."));
      expect(await list(sessionId)).toMatchObject([
        { number: 1, savedByTaskRunId: null, saved: false },
        { number: 2, savedByTaskRunId: null, saved: false },
        { number: 3, savedByTaskRunId: null, saved: false },
      ]);
    },
  );

  serialTest(
    "the latest draft carries its steps' content and documents, and is saved until the next draft",
    async () => {
      const { sessionId } = await open();
      const { bundle, withPrompt, pipelineKey } = newBundle("First prompt.");
      await draft(sessionId, bundle);

      const shown = await latest(sessionId);
      expect(shown).toMatchObject({
        number: 1,
        saved: false,
        machineName: null,
        provider: null,
        bundle: {
          steps: [{ prompt: "First prompt.", base: null }],
          pipeline: { base: null, document: { key: pipelineKey } },
          automation: null,
        },
        versions: {
          steps: [{ status: "draft" }],
          pipeline: { key: pipelineKey, status: "draft" },
        },
      });

      await unwrapAsync(session(sessionId).save.post(undefined, headersFor()));
      expect(await latest(sessionId)).toMatchObject({ number: 1, saved: true });

      await draft(sessionId, withPrompt("Second prompt.", 1));
      const next = await latest(sessionId);
      expect(next).toMatchObject({
        number: 2,
        saved: false,
        bundle: { steps: [{ prompt: "Second prompt.", base: 1 }] },
      });
    },
  );

  serialTest(
    "Restore posts an older draft's bundle: it becomes the next draft and history stays",
    async () => {
      const { sessionId } = await open();
      const { bundle, withPrompt } = newBundle("First prompt.");
      await draft(sessionId, bundle);
      await draft(sessionId, withPrompt("Second prompt."));

      const one = await byNumber(sessionId, 1);
      const two = await byNumber(sessionId, 2);
      expect(one.bundle.steps[0]?.prompt).toBe("First prompt.");
      expect(two.bundle.steps[0]?.prompt).toBe("Second prompt.");

      await draft(sessionId, one.bundle);

      expect((await list(sessionId)).map((each) => each.number)).toEqual([
        1, 2, 3,
      ]);
      const three = await latest(sessionId);
      expect(three?.number).toBe(3);
      const withoutVersions = (bundle: SaveBuilderDraftsBody) => ({
        ...bundle,
        steps: bundle.steps.map((step) => ({ ...step, version: 0 })),
      });
      expect(withoutVersions(required(three).bundle)).toEqual(
        withoutVersions(one.bundle),
      );
      expect(three?.versions.steps[0]?.version).toBe(3);
      expect(await byNumber(sessionId, 1)).toEqual(one);
      expect(await byNumber(sessionId, 2)).toEqual(two);

      const missing = await session(sessionId)
        .drafts({ number: "9" })
        .get(headersFor());
      expect(missing.error?.status).toBe(404);
    },
  );

  serialTest(
    "a draft a run saved names the run's machine and its AI provider",
    async () => {
      const { sessionId, taskRunId } = await open();
      const machineId = `machine-${crypto.randomUUID().slice(0, 8)}`;
      await getDb()
        .insert(machines)
        .values({
          userId: h.requireSetup().ownerId,
          machineId,
          name: "connor-laptop",
          providersJson: {
            ids: ["anthropic", "openai"],
            defaultModel: "anthropic/claude-sonnet-4-5",
          },
          schemaVersion: 1,
        });
      const { projectId, headers } = h.requireSetup();
      const claims = await unwrapAsync(
        h.apiClient.api["task-runs"].claims.post(
          {
            projectId,
            workerId: `chat-${crypto.randomUUID()}`,
            batchSize: 50,
            leaseDurationSeconds: 30,
            machineId,
          },
          { headers },
        ),
      );
      const claimToken = claims.find(
        (each) => each.task.id === taskRunId,
      )?.claimToken;
      if (!claimToken) throw new Error("Expected to claim the chat's run");

      const { bundle } = newBundle();
      await unwrapAsync(
        h.apiClient.api["task-runs"]({ taskRunId })["pipeline-drafts"].post(
          { claimToken, ...bundle },
          { headers },
        ),
      );

      expect(await latest(sessionId)).toMatchObject({
        number: 1,
        savedByTaskRunId: taskRunId,
        machineName: "connor-laptop",
        provider: "anthropic",
      });
      expect(await list(sessionId)).toMatchObject([
        { number: 1, savedByTaskRunId: taskRunId },
      ]);
    },
  );
});
