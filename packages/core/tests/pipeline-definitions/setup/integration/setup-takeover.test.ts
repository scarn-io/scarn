/**
 * A push takes over a key a setup owns (setups-and-library decisions 17–18):
 * the push writes as usual, the definition is git's again, the setup's
 * ownership of the key ends, and the setup is `graduating` until it owns no
 * keys, then `graduated`. A builder session drafting on a key a push took
 * over can't Save it.
 */
import type { AutomationDocument } from "@scarn/shared-core/automations";
import { describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { and, desc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automations, pipelineGraphs, stepDefinitions } from "@/lib/db/schema";
import { bugReproEntry, libraryEntryRef } from "@scarn/sdk/library";
import type { z } from "zod";
import type { saveBuilderDraftsBodySchema } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";

type SaveBuilderDraftsBody = z.input<typeof saveBuilderDraftsBodySchema>;
type BundleStep = SaveBuilderDraftsBody["steps"][number];

const bugRepro = libraryEntryRef(bugReproEntry);

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | {
        code?: string;
        detail?: string;
        meta?: Record<string, unknown>;
        status?: number;
      }
    | undefined;

describe("a push taking over a setup's keys", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const projectId = () => h.requireSetup().projectId;
  const api = () => h.apiClient.api;
  const project = () => api().projects({ projectId: projectId() });
  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });

  /** Installs bug-repro under `baseKey` through a builder session's Save. */
  const install = async (baseKey: string) => {
    const opened = await unwrapAsync(
      project().builder.conversations.post(
        { entryRef: bugRepro },
        headersFor(),
      ),
    );
    const sessionId = parseUuidV7(opened.id);
    await unwrapAsync(
      session(sessionId).drafts.post(
        { entry: bugRepro, options: {}, baseKey },
        headersFor(),
      ),
    );
    const saved = await unwrapAsync(
      session(sessionId).save.post({}, headersFor()),
    );
    const draft = (
      await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
    ).draft;
    if (!draft) throw new Error("Expected a draft");
    return { sessionId, saved, draft };
  };

  const getSetup = (setupId: string) =>
    unwrapAsync(
      project()
        .setups({ setupId: parseUuidV7(setupId) })
        .get(headersFor()),
    );

  const pushStep = (step: BundleStep, prompt?: string) => {
    const { base, ...body } = step;
    void base;
    return api()["step-definitions"].put(
      { ...body, ...(prompt ? { prompt } : {}), projectId: projectId() },
      headersFor(),
    );
  };

  const latestStepRow = async (key: string) =>
    (
      await getDb()
        .select()
        .from(stepDefinitions)
        .where(
          and(
            eq(stepDefinitions.projectId, projectId()),
            eq(stepDefinitions.key, key),
          ),
        )
        .orderBy(desc(stepDefinitions.version))
        .limit(1)
    )[0];

  serialTest(
    "pushing one key makes the setup graduating; pushing the rest makes it graduated, and it still lists every key",
    async () => {
      const baseKey = shortKey("bugs");
      const { saved, draft } = await install(baseKey);
      const setupId = saved.setup.id;
      const takenOverFrom = { setupId, setupKey: baseKey, graduated: false };
      const [first, ...rest] = draft.bundle.steps;
      if (!first || rest.length === 0) {
        throw new Error("bug-repro must build at least two steps");
      }
      const pipelineId = saved.pipeline?.id ?? "";
      const pipelineDocument = (draft.bundle.pipeline?.document ??
        {}) as unknown as PipelineDocument;
      const automationDocument = draft.bundle.automation?.document ?? {};
      const automationKey = saved.automation?.key ?? "";
      expect(automationKey).not.toBe("");

      const pushed = await unwrapAsync(pushStep(first, "Pushed from git."));
      expect(pushed).toMatchObject({
        key: first.key,
        origin: "push",
        prompt: "Pushed from git.",
        takenOverFrom,
      });
      expect((await latestStepRow(first.key))?.setupId).toBeNull();

      const graduating = await getSetup(setupId);
      expect(graduating.state).toBe("graduating");
      const keyOf = (key: string, kind: string) =>
        graduating.keys.find(
          (each) => each.key === key && each.definitionKind === kind,
        );
      expect(keyOf(first.key, "step")?.ownedUntil).not.toBeNull();
      expect(keyOf(baseKey, "pipeline")?.ownedUntil).toBeNull();

      const archived = await api()
        ["step-definitions"]({ stepDefinitionId: parseUuidV7(pushed.id) })
        .archive.put(undefined, headersFor());
      expect(archived.error).toBeNull();
      const [stillOwned] = rest;
      const stillOwnedRow = await latestStepRow(stillOwned?.key ?? "");
      const refused = await api()
        ["step-definitions"]({
          stepDefinitionId: parseUuidV7(stillOwnedRow?.id ?? ""),
        })
        .archive.put(undefined, headersFor());
      expect(errorOf(refused.error)).toMatchObject({
        status: 409,
        code: "DEFINITION_OWNED_BY_SETUP",
      });

      for (const step of rest) {
        const unchanged = await unwrapAsync(pushStep(step));
        expect(unchanged.takenOverFrom).toEqual(takenOverFrom);
      }
      const published = await unwrapAsync(
        api()
          ["pipeline-definitions"]({
            pipelineDefinitionId: parseUuidV7(pipelineId),
          })
          .versions.post({ document: pipelineDocument }, headersFor()),
      );
      expect(published).toMatchObject({ published: false, takenOverFrom });
      expect((await getSetup(setupId)).state).toBe("graduating");

      const automation = await unwrapAsync(
        project()
          .automations({ key: automationKey })
          .put(
            { document: automationDocument as unknown as AutomationDocument },
            headersFor(),
          ),
      );
      expect(automation.takenOverFrom).toEqual({
        ...takenOverFrom,
        graduated: true,
      });

      const [pipelineRow] = await getDb()
        .select()
        .from(pipelineGraphs)
        .where(eq(pipelineGraphs.id, pipelineId));
      expect(pipelineRow?.setupId).toBeNull();
      const [automationRow] = await getDb()
        .select()
        .from(automations)
        .where(eq(automations.id, automation.automation.id));
      expect(automationRow?.setupId).toBeNull();

      const graduated = await getSetup(setupId);
      expect(graduated.state).toBe("graduated");
      expect(graduated.keys).toHaveLength(draft.bundle.steps.length + 2);
      for (const key of graduated.keys) {
        expect(key.ownedUntil).not.toBeNull();
      }

      const again = await unwrapAsync(pushStep(first, "Pushed from git."));
      expect(again.takenOverFrom).toBeNull();
    },
  );

  serialTest(
    "a session's Save fails on a key a push took over since it drafted",
    async () => {
      const baseKey = shortKey("stale");
      const { sessionId, draft } = await install(baseKey);
      const [first, ...rest] = draft.bundle.steps;
      if (!first) throw new Error("bug-repro built no steps");
      const active = draft.versions.steps.find(
        (step) => step.key === first.key,
      );
      await unwrapAsync(
        session(sessionId).drafts.post(
          {
            ...draft.bundle,
            steps: [
              {
                ...first,
                base: active?.version ?? null,
                prompt: `${first.prompt}\n\nBe brief.`,
              },
              ...rest.map((step) => ({
                ...step,
                base:
                  draft.versions.steps.find((each) => each.key === step.key)
                    ?.version ?? null,
              })),
            ],
            pipeline: draft.bundle.pipeline
              ? {
                  ...draft.bundle.pipeline,
                  base: draft.versions.pipeline?.version ?? null,
                }
              : null,
            automation: draft.bundle.automation
              ? {
                  ...draft.bundle.automation,
                  base: draft.versions.automation?.version ?? null,
                }
              : null,
          },
          headersFor(),
        ),
      );

      await unwrapAsync(pushStep(first, "Pushed from git."));
      const { error } = await session(sessionId).save.post({}, headersFor());

      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "BUILDER_BUNDLE_BASE_STALE",
        detail: `Someone changed ${first.key} since you started.`,
      });
    },
  );
});
