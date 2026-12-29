/**
 * Builder drafts (ADR 0029): draft pipeline, automation and step versions
 * round-trip their status, builder session and saving task run, and deleting
 * the designer chat deletes that session's drafts but leaves active versions.
 */
import { describe, expect } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  automationVersions,
  automations,
  pipelineGraphVersions,
  pipelineGraphs,
  stepDefinitions,
} from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { Result } from "@/lib/result";
import { AutomationVersionEntity } from "@/pipeline-definitions/automation/domain/automation-version-entity";
import { DrizzleAutomationRepo } from "@/pipeline-definitions/automation/infra/drizzle-automation-repo";
import { PipelineGraphVersionEntity } from "@/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import { DrizzlePipelineGraphVersionRepo } from "@/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import type { AutomationDocument } from "@scarn/shared-core/automations";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { serialTest } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

type Session = { builderSessionId: UuidV7; savedByTaskRunId: UuidV7 } | null;

describe("builder drafts", () => {
  const { h, created, remove } = createRepoConversationHarness();
  const stepRepo = new DrizzleStepDefinitionRepo();
  const versionRepo = new DrizzlePipelineGraphVersionRepo();
  const automationRepo = new DrizzleAutomationRepo();

  const step = async (projectId: UuidV7, key: string, session: Session) =>
    await stepRepo.create(
      StepDefinitionEntity.create({
        projectId,
        key,
        name: "Plan",
        prompt: "Plan the work",
        version: session ? 2 : 1,
        kind: "user_defined",
        inputSchemaJson: { type: "object" },
        resultSchemaJson: { type: "object" },
        taskExecutionConfigId: null,
        status: session ? "draft" : "active",
        ...session,
      }),
    );

  const pipelineVersion = async (
    pipelineGraphId: UuidV7,
    version: number,
    document: PipelineDocument,
    pinned: StepDefinitionEntity,
    session: Session,
  ) =>
    await versionRepo.insert(
      PipelineGraphVersionEntity.create({
        pipelineGraphId,
        version,
        definitionJson: document,
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
        steps: [{ stepKey: pinned.key, stepDefinitionId: pinned.id }],
        ...(session ? { status: "draft" as const, ...session } : {}),
      }),
    );

  const automationVersion = async (
    automationId: UuidV7,
    version: number,
    document: AutomationDocument,
    session: Session,
  ) =>
    await automationRepo.insertVersion(
      AutomationVersionEntity.create({
        automationId,
        version,
        document,
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
        publishedAt: new Date(),
        ...(session ? { status: "draft" as const, ...session } : {}),
      }),
    );

  const seed = async () => {
    const { projectId } = h.requireSetup();
    const chat = await created();
    const session = {
      builderSessionId: chat.conversationId,
      savedByTaskRunId: chat.taskRunId,
    };
    const stepKey = `plan_${crypto.randomUUID().slice(0, 8)}`;
    const activeStep = await step(projectId, stepKey, null);
    const draftStep = await step(projectId, stepKey, session);

    const pipelineGraphId = createUuidV7();
    const pipelineKey = `draft_${crypto.randomUUID().slice(0, 8)}`;
    await getDb().insert(pipelineGraphs).values({
      id: pipelineGraphId,
      projectId,
      key: pipelineKey,
      name: "Draft pipeline",
    });
    const document = singleStepPipelineDocument(pipelineKey, stepKey);
    const activePipeline = await pipelineVersion(
      pipelineGraphId,
      1,
      document,
      activeStep,
      null,
    );
    const draftPipeline = await pipelineVersion(
      pipelineGraphId,
      2,
      document,
      draftStep,
      session,
    );

    const automationId = createUuidV7();
    const automationKey = `draft_${crypto.randomUUID().slice(0, 8)}`;
    await getDb().insert(automations).values({
      id: automationId,
      projectId,
      key: automationKey,
      scope: "project",
    });
    const automationDocument = {
      kind: "automation",
      schemaVersion: 1,
      key: automationKey,
      scope: "project",
      rules: [],
    } as unknown as AutomationDocument;
    const activeAutomation = await automationVersion(
      automationId,
      1,
      automationDocument,
      null,
    );
    const draftAutomation = await automationVersion(
      automationId,
      2,
      automationDocument,
      session,
    );
    return {
      chat,
      session,
      active: {
        step: activeStep,
        pipeline: activePipeline,
        automation: activeAutomation,
      },
      draft: {
        step: draftStep,
        pipeline: draftPipeline,
        automation: draftAutomation,
      },
    };
  };

  serialTest(
    "a draft round-trips its status, session and task run",
    async () => {
      const { session, active, draft } = await seed();

      expect(draft.step).toMatchObject({ status: "draft", ...session });
      expect(draft.pipeline).toMatchObject({ status: "draft", ...session });
      expect(draft.automation).toMatchObject({ status: "draft", ...session });
      const none = { builderSessionId: null, savedByTaskRunId: null };
      expect(active.step).toMatchObject({ status: "active", ...none });
      expect(active.pipeline).toMatchObject({ status: "active", ...none });
      expect(active.automation).toMatchObject({ status: "active", ...none });

      expect(await stepRepo.load(draft.step.id)).toMatchObject(session);
      expect(
        await versionRepo.loadByNumber(draft.pipeline.pipelineGraphId, 2),
      ).toMatchObject({ id: draft.pipeline.id, status: "draft", ...session });
      const [draftAutomationRow] = await getDb()
        .select()
        .from(automationVersions)
        .where(eq(automationVersions.id, draft.automation.id));
      expect(draftAutomationRow).toMatchObject({
        status: "draft",
        ...session,
      });
    },
  );

  serialTest("live reads skip drafts but numbering counts them", async () => {
    const { active, draft } = await seed();

    expect(
      await versionRepo.loadLatestActiveByGraphId(
        draft.pipeline.pipelineGraphId,
      ),
    ).toMatchObject({ id: active.pipeline.id, status: "active" });
    expect(
      await versionRepo.loadLatestVersionNumber(draft.pipeline.pipelineGraphId),
    ).toBe(2);
    expect(
      await automationRepo.loadLatestActiveVersion(
        draft.automation.automationId,
      ),
    ).toMatchObject({ id: active.automation.id, status: "active" });
    expect(
      await automationRepo.loadLatestVersionNumber(
        draft.automation.automationId,
      ),
    ).toBe(2);
  });

  serialTest(
    "a draft pipeline version pins the session's draft steps",
    async () => {
      const { session, draft } = await seed();

      const loaded = await new DrizzlePipelineGraphVersionRepo().load(
        draft.pipeline.id,
      );
      expect(loaded?.steps).toEqual([
        { stepKey: draft.step.key, stepDefinitionId: draft.step.id },
      ]);
      const [pinned] = await stepRepo.loadMany(
        loaded?.steps.map((step) => step.stepDefinitionId) ?? [],
      );
      expect(pinned).toMatchObject({
        id: draft.step.id,
        status: "draft",
        ...session,
      });
    },
  );

  serialTest(
    "deleting the designer chat deletes its drafts, not active versions",
    async () => {
      const { chat, active, draft } = await seed();

      Result.unwrap(await remove(chat.conversationId));

      const db = getDb();
      const steps = await db
        .select({ id: stepDefinitions.id })
        .from(stepDefinitions)
        .where(inArray(stepDefinitions.id, [active.step.id, draft.step.id]));
      expect(steps.map((row) => row.id)).toEqual([active.step.id]);
      const pipelines = await db
        .select({ id: pipelineGraphVersions.id })
        .from(pipelineGraphVersions)
        .where(
          eq(
            pipelineGraphVersions.pipelineGraphId,
            active.pipeline.pipelineGraphId,
          ),
        );
      expect(pipelines.map((row) => row.id)).toEqual([active.pipeline.id]);
      const automationRows = await db
        .select({ id: automationVersions.id })
        .from(automationVersions)
        .where(
          eq(automationVersions.automationId, active.automation.automationId),
        );
      expect(automationRows.map((row) => row.id)).toEqual([
        active.automation.id,
      ]);
    },
  );
});
