/**
 * Live reads skip builder drafts (ADR 0029, plan decision 7): a draft
 * pipeline version never runs or becomes current, a draft step never shows in
 * the step list or catalog and never runs as a Task, and an automation keeps
 * using its latest active version. Version numbers count drafts.
 */
import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automations, pipelineGraphs } from "@/lib/db/schema";
import { AutomationVersionEntity } from "@/pipeline-definitions/automation/domain/automation-version-entity";
import { activatePipelineGraphVersion } from "@/pipeline-definitions/pipeline-graph/application/activate-pipeline-graph-version";
import { publishPipelineVersion } from "@/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import { PipelineGraphVersionEntity } from "@/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { loadDesignerCatalog } from "@/tasks/task-run/application/task-run-worker-context-designer-catalog";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";

type Session = { builderSessionId: UuidV7; savedByTaskRunId: UuidV7 };

const shortKey = (name: string) =>
  `${name}_${crypto.randomUUID().slice(0, 8)}`;

describe("live reads skip builder drafts", () => {
  const { h, created } = createRepoConversationHarness();
  const repos = () => h.appContext;
  const userAuthz = () =>
    h.appContext.createUserAuthorizationService(h.requireSetup().ownerId);

  const session = async (): Promise<Session> => {
    const chat = await created();
    return {
      builderSessionId: chat.conversationId,
      savedByTaskRunId: chat.taskRunId,
    };
  };

  const activeStep = async (projectId: UuidV7, key = shortKey("plan")) => {
    const { headers } = h.requireSetup();
    const step = await unwrapAsync(
      h.apiClient.api["step-definitions"].post(
        buildAgentStepDefinitionPayload(projectId, key),
        { headers },
      ),
    );
    return step;
  };

  const draftStep = async (
    projectId: UuidV7,
    key: string,
    version: number,
    saved: Session,
  ) =>
    await repos().stepDefinitionRepo.create(
      StepDefinitionEntity.create({
        projectId,
        key,
        name: "Draft plan",
        prompt: "Plan the work, as drafted",
        version,
        kind: "user_defined",
        inputSchemaJson: { type: "object" },
        resultSchemaJson: { type: "object" },
        taskExecutionConfigId: null,
        status: "draft",
        ...saved,
      }),
    );

  const draftPipelineVersion = async (
    pipelineGraphId: UuidV7,
    version: number,
    document: PipelineDocument,
    pinned: StepDefinitionEntity,
    saved: Session,
  ) =>
    await repos().pipelineGraphVersionRepo.insert(
      PipelineGraphVersionEntity.create({
        pipelineGraphId,
        version,
        definitionJson: document,
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
        steps: [{ stepKey: pinned.key, stepDefinitionId: pinned.id }],
        status: "draft",
        ...saved,
      }),
    );

  const newProject = async (): Promise<UuidV7> => {
    const { headers } = h.requireSetup();
    const project = await unwrapAsync(
      h.apiClient.api.projects.post(
        {
          name: "Drafts only",
          description: "Project with only builder drafts",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    return project.id;
  };

  serialTest(
    "a draft pipeline version never runs or becomes current, and numbering counts it",
    async () => {
      const { projectId, headers } = h.requireSetup();
      const step = await activeStep(projectId);
      const document = singleStepPipelineDocument(shortKey("pipe"), step.key);
      const pipeline = await createPipelineFromDocument(
        h.apiClient,
        headers,
        projectId,
        document,
      );
      const pipelineGraphId = pipeline.id;
      const saved = await session();
      const drafted = await draftStep(projectId, step.key, 2, saved);
      const draft = await draftPipelineVersion(
        pipelineGraphId,
        2,
        { ...document, title: "Drafted" },
        drafted,
        saved,
      );

      const loaded = await repos().pipelineGraphVersionRepo.load(draft.id);
      expect(loaded).toMatchObject({ status: "draft", ...saved });
      expect(loaded?.steps).toEqual([
        { stepKey: drafted.key, stepDefinitionId: drafted.id },
      ]);
      const [pinned] = await repos().stepDefinitionRepo.loadMany(
        loaded?.steps.map((each) => each.stepDefinitionId) ?? [],
      );
      expect(pinned).toMatchObject({ id: drafted.id, status: "draft" });

      const run = await createPipelineRun(
        {
          projectId,
          pipeline: pipelineGraphId,
          version: 2,
          workItemId: null,
          input: {},
          startedBy: "actor",
        },
        { ...h.appContext, userAuthz: userAuthz() },
      );
      expect(run.ok ? null : run.error.code).toBe(
        "PIPELINE_GRAPH_VERSION_DRAFT",
      );

      const activated = await activatePipelineGraphVersion(
        { pipelineDefinitionId: pipelineGraphId, version: 2 },
        { ...h.appContext, userAuthz: userAuthz() },
      );
      expect(activated.ok ? null : activated.error.code).toBe(
        "PIPELINE_GRAPH_VERSION_DRAFT",
      );

      const resolved = await repos().pipelineGraphRepo.load(pipelineGraphId);
      expect(resolved?.currentVersion).toMatchObject({
        version: 1,
        status: "active",
      });
      expect(
        await repos().pipelineGraphVersionRepo.loadLatestActiveByGraphId(
          pipelineGraphId,
        ),
      ).toMatchObject({ version: 1 });

      const unchanged = await publishPipelineVersion(
        { pipelineDefinitionId: pipelineGraphId, document, origin: "push" },
        { ...h.appContext, userAuthz: userAuthz() },
      );
      expect(unchanged.ok && unchanged.value).toMatchObject({
        published: false,
        version: { version: 1 },
      });

      const republished = await publishPipelineVersion(
        {
          pipelineDefinitionId: pipelineGraphId,
          document: { ...document, title: "Live" },
          origin: "push",
        },
        { ...h.appContext, userAuthz: userAuthz() },
      );
      expect(republished.ok && republished.value).toMatchObject({
        published: true,
        version: { version: 3 },
      });
      expect(
        (await repos().pipelineGraphRepo.load(pipelineGraphId))
          ?.currentVersion,
      ).toMatchObject({ version: 3 });
    },
  );

  serialTest(
    "a pipeline with only drafts is not live: absent from lists and the catalog",
    async () => {
      const projectId = await newProject();
      const stepKey = shortKey("plan");
      const saved = await session();
      const drafted = await draftStep(projectId, stepKey, 1, saved);
      const pipelineGraphId = createUuidV7();
      const pipelineKey = shortKey("drafted");
      await getDb().insert(pipelineGraphs).values({
        id: pipelineGraphId,
        projectId,
        key: pipelineKey,
        name: "Drafted pipeline",
      });
      await draftPipelineVersion(
        pipelineGraphId,
        1,
        singleStepPipelineDocument(pipelineKey, stepKey),
        drafted,
        saved,
      );

      expect(
        await repos().pipelineGraphRepo.listByProjectId(projectId, {
          includeArchived: true,
        }),
      ).toEqual([]);
      expect(
        await repos().pipelineGraphRepo.hasPublishedVersion(projectId),
      ).toBe(false);
      expect(await repos().stepDefinitionRepo.listByProjectId(projectId)).toEqual(
        [],
      );
      expect(
        await repos().stepDefinitionRepo.findByKey(projectId, stepKey),
      ).toBeNull();
      const catalog = await loadDesignerCatalog(projectId, h.appContext);
      expect(catalog.pipelines).toEqual([]);
      expect(catalog.steps).toEqual([]);
    },
  );

  serialTest(
    "builder draft steps are absent from the step list and catalog and refused as Tasks",
    async () => {
      const { projectId, headers } = h.requireSetup();
      const step = await activeStep(projectId);
      const saved = await session();
      const drafted = await draftStep(projectId, step.key, 2, saved);

      const listed = await unwrapAsync(
        h.apiClient.api["step-definitions"].get({
          query: { projectId },
          headers,
        }),
      );
      const versionsOfKey = listed
        .filter((each) => each.key === step.key)
        .map((each) => each.id);
      expect(versionsOfKey).toEqual([step.id]);
      expect(
        await repos().stepDefinitionRepo.findByKey(projectId, step.key),
      ).toMatchObject({ id: step.id });
      expect(
        await repos().stepDefinitionRepo.loadLatestVersionNumber(
          projectId,
          step.key,
        ),
      ).toBe(2);

      const catalog = await loadDesignerCatalog(projectId, h.appContext);
      expect(
        catalog.steps.filter((each) => each.key === step.key),
      ).toMatchObject([{ name: step.name }]);

      const workItemId = await h.seedItem();
      const refused = await h.apiClient.api.tasks.post(
        {
          projectId,
          workItemId,
          stepDefinitionId: drafted.id,
          stepDefinitionVersion: drafted.version,
        },
        { headers },
      );
      expect(refused.error?.value).toMatchObject({
        code: "STEP_DEFINITION_BUILDER_DRAFT",
      });
    },
  );

  serialTest(
    "a push never touches a draft, and numbers after it",
    async () => {
      const { projectId, headers } = h.requireSetup();
      const step = await activeStep(projectId);
      const saved = await session();
      const drafted = await draftStep(projectId, step.key, 2, saved);
      const push = async (prompt: string) =>
        await unwrapAsync(
          h.apiClient.api["step-definitions"].put(
            { ...buildAgentStepDefinitionPayload(projectId, step.key), prompt },
            { headers },
          ),
        );

      const unchanged = await push(step.prompt ?? "");
      const changed = await push("Plan the work, as pushed");

      expect(unchanged.id).toBe(step.id);
      expect(changed).toMatchObject({ version: 3, status: "active" });
      expect(
        (await repos().stepDefinitionRepo.load(drafted.id))?.toJSON(),
      ).toEqual(drafted.toJSON());
    },
  );

  serialTest(
    "an automation keeps its latest active version; one with only drafts is not live",
    async () => {
      const { projectId, headers } = h.requireSetup();
      const saved = await session();
      const document = (key: string, title: string) =>
        ({
          kind: "automation",
          schemaVersion: 1,
          key,
          title,
          scope: "project",
          rules: [],
        }) as unknown as AutomationDocument;
      const insertAutomation = async (key: string) => {
        const id = createUuidV7();
        await getDb()
          .insert(automations)
          .values({ id, projectId, key, scope: "project", enabled: true });
        return id;
      };
      const insertVersion = async (
        automationId: UuidV7,
        version: number,
        content: AutomationDocument,
        draft: boolean,
      ) =>
        await repos().automationRepo.insertVersion(
          AutomationVersionEntity.create({
            automationId,
            version,
            document: content,
            schemaVersion: 1,
            contentHash: crypto.randomUUID(),
            publishedAt: new Date(),
            ...(draft ? { status: "draft" as const, ...saved } : {}),
          }),
        );

      const liveKey = shortKey("live");
      const liveId = await insertAutomation(liveKey);
      const active = await insertVersion(
        liveId,
        1,
        document(liveKey, "Active"),
        false,
      );
      await insertVersion(liveId, 2, document(liveKey, "Drafted"), true);
      const draftKey = shortKey("drafted");
      const draftId = await insertAutomation(draftKey);
      await insertVersion(draftId, 1, document(draftKey, "Drafted"), true);

      for (const list of [
        await repos().automationRepo.listByProjectId(projectId),
        await repos().automationRepo.listEnabledProjectAutomations(projectId),
      ]) {
        const keys = list.map(({ automation }) => automation.key);
        expect(keys).toContain(liveKey);
        expect(keys).not.toContain(draftKey);
        expect(
          list.find(({ automation }) => automation.key === liveKey)
            ?.latestVersion,
        ).toMatchObject({ id: active.id, status: "active" });
      }
      expect(
        await repos().automationRepo.loadLatestActiveVersion(liveId),
      ).toMatchObject({ id: active.id });
      expect(
        await repos().automationRepo.loadLatestActiveVersion(draftId),
      ).toBeNull();
      const catalog = await loadDesignerCatalog(projectId, h.appContext);
      expect(catalog.automations.map((each) => each.key)).not.toContain(
        draftKey,
      );

      const published = await unwrapAsync(
        h.apiClient.api
          .projects({ projectId })
          .automations({ key: draftKey })
          .put({ document: document(draftKey, "Published") }, { headers }),
      );
      expect(published).toMatchObject({ published: true });
      expect(
        await repos().automationRepo.loadLatestActiveVersion(draftId),
      ).toMatchObject({ version: 2, status: "active" });
      expect(
        (await repos().automationRepo.listByProjectId(projectId)).map(
          ({ automation }) => automation.key,
        ),
      ).toContain(draftKey);
    },
  );
});
