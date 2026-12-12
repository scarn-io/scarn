/**
 * Library picks (setups-and-library decision 33): opening a session on an
 * entry, or posting `{ entry, options, baseKey }` to its drafts, runs the
 * entry's `build` on the server, saves it as the next draft with origin
 * `library:<ref>@<version>`, and records the pick with that draft.
 */
import { describe, expect } from "bun:test";
import { asc, eq, inArray } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  automationVersions,
  builderDrafts,
  builderLibraryPicks,
  pipelineGraphVersions,
  stepDefinitions,
} from "@/lib/db/schema";
import {
  bugReproEntry,
  libraryEntryRef,
  wayfinderEntry,
} from "@scarn/sdk/library";
import { defaultLibraryBundle } from "@/pipeline-definitions/library/domain/library-bundle";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";

const bugRepro = libraryEntryRef(bugReproEntry);

describe("builder library picks", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const project = () =>
    h.apiClient.api.projects({ projectId: h.requireSetup().projectId });
  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });

  const open = async (): Promise<UuidV7> => {
    const opened = await unwrapAsync(
      project().builder.conversations.post(
        { entryRef: bugRepro },
        headersFor(),
      ),
    );
    return parseUuidV7(opened.id);
  };

  const picksOf = async (sessionId: UuidV7) =>
    await getDb()
      .select()
      .from(builderLibraryPicks)
      .where(eq(builderLibraryPicks.builderSessionId, sessionId))
      .orderBy(asc(builderLibraryPicks.createdAt), asc(builderLibraryPicks.id));

  const draftsOf = async (sessionId: UuidV7) =>
    await getDb()
      .select()
      .from(builderDrafts)
      .where(eq(builderDrafts.builderSessionId, sessionId))
      .orderBy(asc(builderDrafts.number));

  serialTest(
    "opening an entry records one pick tied to draft 1, its versions from the library",
    async () => {
      const sessionId = await open();

      const [draft] = await draftsOf(sessionId);
      const picks = await picksOf(sessionId);
      expect(picks).toHaveLength(1);
      const [pick] = picks;
      expect(pick).toMatchObject({
        builderDraftId: draft?.id,
        entryRef: bugRepro,
        baseKey: bugReproEntry.defaultBaseKey,
        optionsJson: {},
        schemaVersion: 1,
      });
      expect(pick?.buildHash).toMatch(/^[0-9a-f]{64}$/);

      const origin = `library:${bugRepro}@${pick?.resolvedVersion ?? ""}`;
      const latest = (
        await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
      ).draft;
      expect(latest?.libraryPick).toEqual({
        entryRef: bugRepro,
        resolvedVersion: pick?.resolvedVersion ?? "",
        options: {},
        baseKey: bugReproEntry.defaultBaseKey,
      });
      const stepIds = latest?.versions.steps.map((step) => step.id) ?? [];
      const steps = await getDb()
        .select({ origin: stepDefinitions.origin })
        .from(stepDefinitions)
        .where(inArray(stepDefinitions.id, stepIds));
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.every((step) => step.origin === origin)).toBe(true);
      const [pipeline] = await getDb()
        .select({ origin: pipelineGraphVersions.origin })
        .from(pipelineGraphVersions)
        .where(
          eq(
            pipelineGraphVersions.id,
            latest?.versions.pipeline?.versionId ?? "",
          ),
        );
      expect(pipeline?.origin).toBe(origin);
      if (latest?.versions.automation) {
        const [automation] = await getDb()
          .select({ origin: automationVersions.origin })
          .from(automationVersions)
          .where(
            eq(automationVersions.id, latest.versions.automation.versionId),
          );
        expect(automation?.origin).toBe(origin);
      }

      const history = await unwrapAsync(
        session(sessionId).drafts.get(headersFor()),
      );
      expect(
        history.map((entry) => entry.libraryPick?.entryRef ?? null),
      ).toEqual([bugRepro]);
    },
  );

  serialTest(
    "posting a pick under another base key saves draft 2 under it and records a second pick",
    async () => {
      const sessionId = await open();

      const saved = await unwrapAsync(
        session(sessionId).drafts.post(
          { entry: bugRepro, options: {}, baseKey: "other" },
          headersFor(),
        ),
      );
      expect(saved.pipeline?.key).toBe("other");
      expect(saved.steps.every((step) => step.key.startsWith("other"))).toBe(
        true,
      );
      expect(saved.steps.every((step) => step.base === null)).toBe(true);

      const drafts = await draftsOf(sessionId);
      expect(drafts.map((draft) => draft.number)).toEqual([1, 2]);
      const picks = await picksOf(sessionId);
      expect(picks).toHaveLength(2);
      expect(picks[1]).toMatchObject({
        builderDraftId: drafts[1]?.id,
        baseKey: "other",
        entryRef: bugRepro,
      });
      expect(picks[1]?.buildHash).not.toBe(picks[0]?.buildHash);

      const latest = (
        await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
      ).draft;
      expect(latest).toMatchObject({
        number: 2,
        libraryPick: { baseKey: "other" },
      });
    },
  );

  serialTest(
    "invalid options are refused with their issues, nothing written",
    async () => {
      const sessionId = await open();

      const { error } = await session(sessionId).drafts.post(
        { entry: bugRepro, options: "not options", baseKey: "other" },
        headersFor(),
      );
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({ code: "LIBRARY_OPTIONS_INVALID" });
      expect(await draftsOf(sessionId)).toHaveLength(1);
      expect(await picksOf(sessionId)).toHaveLength(1);
    },
  );

  serialTest("an unknown entry is not found", async () => {
    const sessionId = await open();

    const { error } = await session(sessionId).drafts.post(
      { entry: "scarn/no-such-entry", options: {} },
      headersFor(),
    );
    expect(error?.status).toBe(404);
    expect(await picksOf(sessionId)).toHaveLength(1);
  });

  serialTest("an entry the builder can't hold is refused", async () => {
    const sessionId = await open();

    const { error } = await session(sessionId).drafts.post(
      {
        entry: libraryEntryRef(wayfinderEntry),
        options: wayfinderEntry.exampleOptions,
      },
      headersFor(),
    );
    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "LIBRARY_ENTRY_NOT_OPENABLE" });
    expect(await draftsOf(sessionId)).toHaveLength(1);
  });

  serialTest(
    "a bundle body still saves a draft and records no pick",
    async () => {
      const sessionId = await open();
      const bundle = defaultLibraryBundle(bugReproEntry);

      await unwrapAsync(
        session(sessionId).drafts.post(
          {
            ...bundle,
            steps: bundle.steps.map((step) => ({
              ...step,
              prompt: `${step.prompt}\n\nBe brief.`,
            })),
          },
          headersFor(),
        ),
      );

      expect((await draftsOf(sessionId)).map((draft) => draft.number)).toEqual([
        1, 2,
      ]);
      expect(await picksOf(sessionId)).toHaveLength(1);
      const latest = (
        await unwrapAsync(session(sessionId).drafts.latest.get(headersFor()))
      ).draft;
      expect(latest).toMatchObject({ number: 2, libraryPick: null });
    },
  );
});
