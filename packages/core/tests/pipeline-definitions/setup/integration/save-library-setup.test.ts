/**
 * Save through a library setup (setups-and-library decisions 33–35): a
 * session whose latest draft is exactly a library pick's build installs a
 * library setup with that pick's inputs; changed in the chat, it saves a
 * custom setup forked from the entry; Restoring the pick's draft makes it a
 * library setup again.
 */
import { describe, expect } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  automations,
  automationVersions,
  pipelineGraphVersions,
  setups,
  stepDefinitions,
} from "@/lib/db/schema";
import { bugReproEntry, libraryEntryRef } from "@scarn/sdk/library";
import type { z } from "zod";
import type { saveBuilderDraftsBodySchema } from "@/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { installRowCounts } from "./install-library-setup-support";

type SaveBuilderDraftsBody = z.input<typeof saveBuilderDraftsBodySchema>;

const bugRepro = libraryEntryRef(bugReproEntry);

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

describe("library setups saved from the builder", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const projectId = () => h.requireSetup().projectId;
  const ownerId = () => h.requireSetup().ownerId;
  const project = () => h.apiClient.api.projects({ projectId: projectId() });
  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });

  /** Opens a session on bug-repro and picks it again under `baseKey`. */
  const openPicked = async (baseKey: string): Promise<UuidV7> => {
    const opened = await unwrapAsync(
      project().builder.conversations.post({ entryRef: bugRepro }, headersFor()),
    );
    const sessionId = parseUuidV7(opened.id);
    await pick(sessionId, baseKey);
    return sessionId;
  };
  const pick = (sessionId: UuidV7, baseKey: string) =>
    unwrapAsync(
      session(sessionId).drafts.post(
        { entry: bugRepro, options: {}, baseKey },
        headersFor(),
      ),
    );
  const draft = (sessionId: UuidV7, bundle: SaveBuilderDraftsBody) =>
    unwrapAsync(session(sessionId).drafts.post(bundle, headersFor()));
  const save = (sessionId: UuidV7) =>
    session(sessionId).save.post({}, headersFor());
  const latest = async (sessionId: UuidV7) => {
    const shown = (
      await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
    ).draft;
    if (!shown) throw new Error("Expected a draft");
    return shown;
  };
  const byNumber = (sessionId: UuidV7, number: number) =>
    unwrapAsync(
      session(sessionId).drafts({ number: String(number) }).get(headersFor()),
    );

  /** `bundle` with every item's `base` on its key's version now active, as Restore after a Save posts it. */
  const rebased = async (
    sessionId: UuidV7,
    bundle: SaveBuilderDraftsBody,
  ): Promise<SaveBuilderDraftsBody> => {
    const { versions } = await latest(sessionId);
    const stepBase = new Map(
      versions.steps.map((step) => [step.key, step.version] as const),
    );
    return {
      steps: bundle.steps.map((step) => ({
        ...step,
        base: stepBase.get(step.key) ?? null,
      })),
      pipeline: bundle.pipeline
        ? { ...bundle.pipeline, base: versions.pipeline?.version ?? null }
        : null,
      automation: bundle.automation
        ? { ...bundle.automation, base: versions.automation?.version ?? null }
        : null,
    };
  };

  serialTest(
    "saving an unchanged pick installs a library setup and turns it on, its versions from the library and owned by it",
    async () => {
      const baseKey = shortKey("bugs");
      const sessionId = await openPicked(baseKey);
      const shown = await latest(sessionId);

      const saved = await unwrapAsync(save(sessionId));

      expect(saved.setup).toMatchObject({
        kind: "library",
        key: baseKey,
        entryRef: bugRepro,
        resolvedVersion: shown.libraryPick?.resolvedVersion,
        versionSpec: shown.libraryPick?.resolvedVersion,
        options: {},
        conversationId: sessionId,
        createdByUserId: ownerId(),
      });
      expect(saved.pipeline).toMatchObject({ key: baseKey, activated: true });
      expect(saved.automation).toMatchObject({ activated: true, enabled: true });
      const [row] = await getDb()
        .select()
        .from(setups)
        .where(eq(setups.id, saved.setup.id));
      expect(row?.conversationId).toBe(sessionId);

      const origin = `library:${bugRepro}@${shown.libraryPick?.resolvedVersion ?? ""}`;
      const steps = await getDb()
        .select()
        .from(stepDefinitions)
        .where(
          inArray(
            stepDefinitions.id,
            shown.versions.steps.map((step) => step.id),
          ),
        );
      expect(steps.length).toBeGreaterThan(0);
      for (const step of steps) {
        expect(step).toMatchObject({
          status: "active",
          origin,
          setupId: saved.setup.id,
        });
      }
      const [pipeline] = await getDb()
        .select()
        .from(pipelineGraphVersions)
        .where(
          eq(pipelineGraphVersions.id, shown.versions.pipeline?.versionId ?? ""),
        );
      expect(pipeline).toMatchObject({ status: "active", origin });
      const [automationVersion] = await getDb()
        .select()
        .from(automationVersions)
        .where(
          eq(
            automationVersions.id,
            shown.versions.automation?.versionId ?? "",
          ),
        );
      expect(automationVersion).toMatchObject({ status: "active", origin });
      const [automation] = await getDb()
        .select()
        .from(automations)
        .where(eq(automations.id, automationVersion?.automationId ?? ""));
      expect(automation).toMatchObject({
        setupId: saved.setup.id,
        enabled: true,
        enabledByUserId: ownerId(),
      });

      const again = await unwrapAsync(save(sessionId));
      expect(again.setup).toMatchObject({ id: saved.setup.id, kind: "library" });
      expect(again.pipeline).toMatchObject({ activated: false });
      const live = await getDb()
        .select()
        .from(setups)
        .where(eq(setups.conversationId, sessionId));
      expect(live).toHaveLength(1);
    },
  );

  serialTest(
    "picking other inputs then Restoring the first pick's draft installs with the first pick's inputs",
    async () => {
      const first = shortKey("first");
      const sessionId = await openPicked(first);
      const firstDraft = await latest(sessionId);
      await pick(sessionId, shortKey("second"));

      await draft(sessionId, (await byNumber(sessionId, firstDraft.number)).bundle);
      const saved = await unwrapAsync(save(sessionId));

      expect(saved.setup).toMatchObject({
        kind: "library",
        key: first,
        entryRef: bugRepro,
        options: {},
      });
      expect(saved.pipeline?.key).toBe(first);
    },
  );

  serialTest(
    "a pick changed in the chat saves a custom setup forked from the entry; Restoring the pick's draft makes it a library setup again",
    async () => {
      const baseKey = shortKey("forked");
      const sessionId = await openPicked(baseKey);
      const picked = await latest(sessionId);
      const resolvedVersion = picked.libraryPick?.resolvedVersion;
      await draft(sessionId, {
        ...picked.bundle,
        steps: picked.bundle.steps.map((step, index) =>
          index === 0 ? { ...step, prompt: `${step.prompt}\n\nBe brief.` } : step,
        ),
      });

      const custom = await unwrapAsync(save(sessionId));
      expect(custom.setup).toMatchObject({
        kind: "custom",
        key: baseKey,
        entryRef: bugRepro,
        resolvedVersion,
        conversationId: sessionId,
      });

      await draft(sessionId, await rebased(sessionId, picked.bundle));
      const library = await unwrapAsync(save(sessionId));
      expect(library.setup).toMatchObject({
        id: custom.setup.id,
        kind: "library",
        key: baseKey,
        entryRef: bugRepro,
        options: {},
        conversationId: sessionId,
      });
      const live = await getDb()
        .select()
        .from(setups)
        .where(eq(setups.conversationId, sessionId));
      expect(live.map((each) => each.id)).toEqual([custom.setup.id]);
    },
  );

  serialTest(
    "a pick whose keys git owns is refused with the owner and a free base key, and nothing is written",
    async () => {
      const baseKey = shortKey("taken");
      const scout = await openPicked(baseKey);
      const [step] = (await latest(scout)).bundle.steps;
      if (!step) throw new Error("bug-repro built no steps");
      const { base, ...body } = step;
      void base;
      await unwrapAsync(
        h.apiClient.api["step-definitions"].put(
          { ...body, projectId: projectId() },
          headersFor(),
        ),
      );
      const sessionId = await openPicked(baseKey);
      const before = await installRowCounts(projectId());

      const { error } = await save(sessionId);

      expect(errorOf(error)).toMatchObject({
        status: 409,
        code: "SETUP_KEY_TAKEN",
        meta: {
          baseKey,
          clashes: [
            { definitionKind: "step", key: step.key, owner: { kind: "git" } },
          ],
          suggestedBaseKey: `${baseKey}-2`,
        },
      });
      expect(await installRowCounts(projectId())).toEqual(before);
    },
  );
});
