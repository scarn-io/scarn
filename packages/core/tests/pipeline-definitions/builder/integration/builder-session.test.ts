/**
 * A builder session (ADR 0029): saving bundles as the session's drafts, Save
 * making them active and turning the automation on, and the `base` checks.
 */
import type { AutomationDocument } from "@scarn/shared-core/automations";
import { describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automationVersions } from "@/lib/db/schema";
import { DrizzlePipelineGraphVersionRepo } from "@/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { workItemAutomationDocument } from "tests/pipeline-definitions/automation/integration/automation-test-support";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";
import {
  agentStep,
  newBundle,
  required,
  shortKey,
  type Bundle,
} from "./builder-session-test-support";

describe("builder sessions", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const project = () => h.apiClient.api.projects({ projectId: projectId() });
  const projectId = () => h.requireSetup().projectId;

  /** Opens a designer chat with a description; its id is the session. */
  const openSession = async (): Promise<UuidV7> => {
    const opened = await unwrapAsync(
      project().builder.conversations.post(
        { body: "Design me a pipeline." },
        headersFor(),
      ),
    );
    return parseUuidV7(opened.id);
  };

  const session = (sessionId: UuidV7) =>
    project().builder.sessions({ sessionId });

  const draft = (sessionId: UuidV7, bundle: Bundle) =>
    session(sessionId).drafts.post(bundle, headersFor());

  const save = (sessionId: UuidV7) =>
    session(sessionId).save.post(undefined, headersFor());

  const latest = (sessionId: UuidV7) =>
    unwrapAsync(session(sessionId).drafts.latest.get(headersFor()));

  const pipelines = () =>
    unwrapAsync(project()["pipeline-definitions"].get(headersFor()));

  const automations = () =>
    unwrapAsync(project().automations.get(headersFor()));

  const errorCode = (error: { value: unknown } | null) =>
    (error?.value as { code?: string } | undefined)?.code;

  serialTest(
    "drafts stay out of live lists until Save, which activates them, enables the automation and records who",
    async () => {
      const sessionId = await openSession();
      const { bundle, pipelineKey, automationKey } = newBundle();

      const drafted = await unwrapAsync(draft(sessionId, bundle));
      expect(drafted.steps).toMatchObject([{ status: "draft", saved: true }]);
      expect(drafted.pipeline).toMatchObject({
        key: pipelineKey,
        status: "draft",
        version: 1,
        base: null,
        saved: true,
      });
      expect(drafted.automation).toMatchObject({
        key: automationKey,
        status: "draft",
        saved: true,
      });
      expect(
        (await pipelines()).find((each) => each.key === pipelineKey)
          ?.currentVersion ?? null,
      ).toBeNull();
      const builderOrigin = {
        origin: "builder",
        createdByUserId: h.requireSetup().ownerId,
        gitCommit: null,
        gitBranch: null,
      };
      expect(
        await new DrizzleStepDefinitionRepo().load(
          parseUuidV7(required(drafted.steps[0]).id),
        ),
      ).toMatchObject(builderOrigin);
      expect(
        await new DrizzlePipelineGraphVersionRepo().load(
          parseUuidV7(required(drafted.pipeline).versionId),
        ),
      ).toMatchObject(builderOrigin);
      const [automationVersion] = await getDb()
        .select()
        .from(automationVersions)
        .where(
          eq(automationVersions.id, required(drafted.automation).versionId),
        );
      expect(automationVersion).toMatchObject(builderOrigin);

      const saved = await unwrapAsync(save(sessionId));
      expect(saved.steps).toMatchObject([{ activated: true }]);
      expect(saved.pipeline).toMatchObject({
        key: pipelineKey,
        activated: true,
      });
      expect(saved.automation).toMatchObject({
        key: automationKey,
        activated: true,
        enabled: true,
      });
      const listed = (await pipelines()).find(
        (each) => each.key === pipelineKey,
      );
      expect(listed?.currentVersion?.id).toBe(drafted.pipeline?.versionId);
      expect(
        (await automations()).find((each) => each.key === automationKey),
      ).toMatchObject({
        enabled: true,
        enabledByUserId: h.requireSetup().ownerId,
        latestVersion: { version: 1 },
      });

      const again = await unwrapAsync(save(sessionId));
      expect(again.steps.every((step) => !step.activated)).toBe(true);
      expect(again.pipeline?.activated).toBe(false);
      expect(again.automation).toMatchObject({
        activated: false,
        enabled: true,
      });
      expect((await latest(sessionId)).draft?.versions.pipeline).toMatchObject({
        status: "active",
        versionId: drafted.pipeline?.versionId,
      });
    },
  );

  serialTest("the same content drafts once", async () => {
    const sessionId = await openSession();
    const { bundle } = newBundle();

    const first = await unwrapAsync(draft(sessionId, bundle));
    const second = await unwrapAsync(draft(sessionId, bundle));

    expect(second.steps).toEqual(
      first.steps.map((step) => ({ ...step, saved: false })),
    );
    expect(second.pipeline).toEqual({
      ...required(first.pipeline),
      saved: false,
    });
    expect(second.automation).toEqual({
      ...required(first.automation),
      saved: false,
    });

    await unwrapAsync(save(sessionId));
    const afterSave = await unwrapAsync(draft(sessionId, bundle));
    expect(afterSave.pipeline).toMatchObject({
      versionId: first.pipeline?.versionId,
      status: "active",
      saved: false,
    });
  });

  serialTest(
    "creating a key the project already has is a 409, and nothing is drafted",
    async () => {
      const { bundle, stepKey, pipelineKey } = newBundle();
      const first = await openSession();
      await unwrapAsync(draft(first, bundle));
      await unwrapAsync(save(first));

      const second = await openSession();
      const changedPipeline = await draft(second, {
        steps: bundle.steps,
        pipeline: {
          base: null,
          document: { ...bundle.pipeline.document, title: "Changed" },
        },
      });
      expect(changedPipeline.error?.status).toBe(409);
      expect(changedPipeline.error?.value).toMatchObject({
        code: "BUILDER_BUNDLE_PIPELINE_EXISTS",
        meta: { kind: "pipeline", key: pipelineKey },
      });

      const changedStep = await draft(second, {
        steps: [agentStep(stepKey, null, "Do something else.")],
      });
      expect(errorCode(changedStep.error)).toBe("BUILDER_BUNDLE_STEP_EXISTS");
      expect(await latest(second)).toEqual({ draft: null });
    },
  );

  /** Pushes the bundle's step, pipeline and automation from git, each at version 1. */
  const seedFromGit = async ({
    bundle,
    stepKey,
    pipelineKey,
    automationKey,
  }: ReturnType<typeof newBundle>) => {
    await unwrapAsync(
      h.apiClient.api["step-definitions"].put(
        { ...buildAgentStepDefinitionPayload(projectId(), stepKey) },
        headersFor(),
      ),
    );
    const pipeline = await createPipelineFromDocument(
      h.apiClient,
      h.requireSetup().headers,
      projectId(),
      singleStepPipelineDocument(pipelineKey, stepKey),
    );
    await unwrapAsync(
      project()
        .automations({ key: automationKey })
        .put(
          {
            document: bundle.automation
              .document as unknown as AutomationDocument,
          },
          headersFor(),
        ),
    );
    return { pipelineId: parseUuidV7(pipeline.id) };
  };

  serialTest(
    "Save refuses a stale base and changes nothing: a push changed the key between drafts",
    async () => {
      const seeded = newBundle();
      const { bundle, stepKey, pipelineKey, automationKey } = seeded;
      const { pipelineId } = await seedFromGit(seeded);

      const editing = (title: string): Bundle => ({
        steps: [agentStep(stepKey, 1)],
        pipeline: {
          base: 1,
          document: { ...bundle.pipeline.document, title },
        },
      });
      const slow = await openSession();
      await unwrapAsync(draft(slow, editing("Slow edit")));
      await unwrapAsync(
        h.apiClient.api["pipeline-definitions"]({
          pipelineDefinitionId: pipelineId,
        }).versions.post(
          {
            document: {
              ...bundle.pipeline.document,
              title: "Pushed",
            } as PipelineDocument,
          },
          headersFor(),
        ),
      );

      const { error } = await save(slow);
      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "BUILDER_BUNDLE_BASE_STALE",
        detail: `Someone changed ${pipelineKey} since you started.`,
      });
      expect(
        (await pipelines()).find((each) => each.key === pipelineKey)
          ?.currentVersion?.definition,
      ).toMatchObject({ title: "Pushed" });

      const stale = await draft(slow, editing("Slow again"));
      expect(errorCode(stale.error)).toBe("BUILDER_BUNDLE_BASE_STALE");
      expect(
        (await automations()).find((each) => each.key === automationKey)
          ?.latestVersion?.version,
      ).toBe(1);
    },
  );

  serialTest(
    "Save is all-or-nothing: a stale automation keeps the session's steps and pipeline drafts",
    async () => {
      const seeded = newBundle();
      const { bundle, stepKey, pipelineKey, automationKey } = seeded;
      await seedFromGit(seeded);

      const slow = await openSession();
      await unwrapAsync(
        draft(slow, {
          steps: [agentStep(stepKey, 1, "A new prompt.")],
          pipeline: {
            base: 1,
            document: { ...bundle.pipeline.document, title: "Slow" },
          },
          automation: {
            base: 1,
            document: { ...bundle.automation.document, title: "Slow" },
          },
        }),
      );
      await unwrapAsync(
        project()
          .automations({ key: automationKey })
          .put(
            {
              document: {
                ...bundle.automation.document,
                title: "Pushed",
              } as unknown as AutomationDocument,
            },
            headersFor(),
          ),
      );

      const { error } = await save(slow);
      expect(errorCode(error)).toBe("BUILDER_BUNDLE_BASE_STALE");
      expect(error?.value).toMatchObject({
        meta: { kind: "automation", key: automationKey },
      });
      const pipeline = (await pipelines()).find(
        (each) => each.key === pipelineKey,
      );
      expect(pipeline?.currentVersion?.version).toBe(1);
      const slowDrafts = (await latest(slow)).draft?.versions;
      expect(slowDrafts?.steps).toMatchObject([
        { key: stepKey, status: "draft" },
      ]);
      expect(slowDrafts?.pipeline?.status).toBe("draft");
    },
  );

  serialTest("another session's drafts are not activated", async () => {
    const { bundle, pipelineKey } = newBundle();
    const mine = await openSession();
    const theirs = await openSession();
    const other = newBundle();
    await unwrapAsync(draft(theirs, other.bundle));
    await unwrapAsync(draft(mine, bundle));

    await unwrapAsync(save(mine));

    const keys = (await pipelines())
      .filter((each) => each.currentVersion !== null)
      .map((each) => each.key);
    expect(keys).toContain(pipelineKey);
    expect(keys).not.toContain(other.pipelineKey);
    expect(
      (await automations()).find((each) => each.key === other.automationKey)
        ?.enabled ?? false,
    ).toBe(false);
    expect((await latest(theirs)).draft?.versions.pipeline?.status).toBe(
      "draft",
    );
  });

  serialTest(
    "a work-item automation is refused with 422 and nothing is drafted",
    async () => {
      const sessionId = await openSession();
      const { bundle } = newBundle();
      const { error } = await draft(sessionId, {
        ...bundle,
        automation: {
          base: null,
          document: workItemAutomationDocument(shortKey("wayfinder"), [
            {
              key: "self-attached",
              event: "self.attached",
              next: { routes: [{ kind: "skip" }] },
            },
          ]),
        },
      });

      expect(error?.status).toBe(422);
      expect(errorCode(error)).toBe(
        "BUILDER_BUNDLE_AUTOMATION_NOT_PROJECT_SCOPE",
      );
      expect(await latest(sessionId)).toEqual({ draft: null });
    },
  );

  serialTest(
    "a chat that isn't a designer chat is not a builder session",
    async () => {
      const chat = await unwrapAsync(
        project().conversations.post(
          { body: "How does it work?" },
          headersFor(),
        ),
      );
      const { error } = await draft(parseUuidV7(chat.id), newBundle().bundle);
      expect(error?.status).toBe(404);
    },
  );
});
