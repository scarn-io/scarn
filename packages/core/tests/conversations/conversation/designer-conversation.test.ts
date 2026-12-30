/**
 * DB-backed coverage for opening a designer chat
 * (`POST /projects/:projectId/builder/conversations`, ADR 0029): its Task's
 * chat config, who may open one, and the worker context's framing and
 * project catalog.
 */
import { afterEach, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { DESIGNER_CHAT_PROMPT } from "@/conversations/conversation/domain/designer-chat-prompt";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import type { ChatConfigLayer } from "@/conversations/chat-config/contracts/chat-config";
import { getDb } from "@/lib/db";
import {
  automationVersions,
  automations,
  conversationMessages,
  pipelineGraphVersions,
  pipelineGraphs,
  projects,
  stepDefinitions,
} from "@/lib/db/schema";
import { serialTest } from "tests/utils";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

describe("designer conversations", () => {
  const { h, headersFor, member, claim, created } =
    createRepoConversationHarness();

  const setChatDefaults = async (chatDefaults: ChatConfigLayer | null) => {
    await getDb()
      .update(projects)
      .set({ chatDefaultsJson: chatDefaults })
      .where(eq(projects.id, h.requireSetup().projectId));
  };

  const open = async (body: string, actorId?: UuidV7) =>
    await h.apiClient.api
      .projects({ projectId: h.requireSetup().projectId })
      .builder.conversations.post({ body }, headersFor(actorId));

  const openedOrThrow = async (body: string) => {
    const { data, error } = await open(body);
    if (error || !data.taskId || !data.latestRun) {
      throw new Error("Expected a designer chat with its Task and first run");
    }
    return { taskId: data.taskId, taskRunId: data.latestRun.id, detail: data };
  };

  /** One active step, one pipeline starting it and one automation starting the pipeline. */
  const seedCatalog = async () => {
    const { projectId } = h.requireSetup();
    const suffix = crypto.randomUUID().slice(0, 8);
    const stepKey = `catalog_step_${suffix}`;
    const pipelineKey = `catalog_pipeline_${suffix}`;
    const automationKey = `catalog_automation_${suffix}`;
    await getDb()
      .insert(stepDefinitions)
      .values({
        id: createUuidV7(),
        projectId,
        key: stepKey,
        name: "Triage bug",
        description: "Labels a bug report.",
        version: 1,
        kind: "user_defined",
        schemaVersion: 1,
        prompt: "Triage it.",
        inputSchemaJson: {
          type: "object",
          properties: { issue: { type: "string" } },
          required: ["issue"],
        },
        resultSchemaJson: {
          type: "object",
          properties: { label: { type: "string" } },
        },
        status: "active",
      });
    const pipelineId = createUuidV7();
    const versionId = createUuidV7();
    await getDb()
      .insert(pipelineGraphs)
      .values({ id: pipelineId, projectId, key: pipelineKey, name: "Triage" });
    await getDb()
      .insert(pipelineGraphVersions)
      .values({
        id: versionId,
        pipelineGraphId: pipelineId,
        version: 1,
        definitionJson: {
          schemaVersion: 1,
          key: pipelineKey,
          title: "Bug triage",
          inputSchema: {
            type: "object",
            properties: { issue: { type: "string" } },
            required: ["issue"],
          },
          start: { to: "triage" },
          nodes: {
            triage: { kind: "step", step: stepKey },
            done: { kind: "succeed" },
          },
        },
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
      });
    await getDb()
      .update(pipelineGraphs)
      .set({ currentVersionId: versionId })
      .where(eq(pipelineGraphs.id, pipelineId));
    const automationId = createUuidV7();
    await getDb().insert(automations).values({
      id: automationId,
      projectId,
      key: automationKey,
      title: "Triage new bugs",
      scope: "project",
    });
    await getDb()
      .insert(automationVersions)
      .values({
        id: createUuidV7(),
        automationId,
        version: 1,
        document: {
          kind: "automation",
          schemaVersion: 1,
          key: automationKey,
          title: "Triage new bugs",
          scope: "project",
          rules: [
            {
              key: "on_created",
              event: "workItem.created",
              next: {
                routes: [{ kind: "pipeline", to: pipelineKey, on: "workItem" }],
              },
            },
          ],
        },
        schemaVersion: 1,
        contentHash: crypto.randomUUID(),
        publishedAt: new Date(),
      });
    return { stepKey, pipelineKey, automationKey };
  };

  afterEach(async () => {
    await setChatDefaults(null);
  });

  serialTest(
    "opens a chat whose Task has the designer config and prompt",
    async () => {
      await setChatDefaults({
        instructions: "Answer in haiku.",
        git: { gitCredentials: "auto", baseBranch: "develop" },
        timeoutSeconds: 600,
        features: {
          workItems: [
            { resource: "workItem", action: "read", scope: "project" },
          ],
        },
      });
      const body = "When someone adds the urgent label, reproduce it.";
      const { taskId, detail } = await openedOrThrow(body);

      expect(detail.messages.map((message) => message.body)).toEqual([body]);
      const task = await h.loadTask(parseUuidV7(taskId));
      expect(task?.prompt).toBe(DESIGNER_CHAT_PROMPT);
      expect(task?.prompt).toContain("`pipeline-authoring` skill");
      expect(task?.prompt).toContain("`scarn-save-pipeline-draft`");
      expect(task?.grants).toEqual([
        { resource: "pipelineDraft", action: "create", scope: "project" },
      ]);
      expect(task?.chatConfigJson).toEqual({
        instructions: DESIGNER_CHAT_PROMPT,
        environment: null,
        git: { baseBranch: "develop", gitCredentials: "none" },
        concurrency: null,
        timeoutSeconds: 600,
        features: { workItems: [], designer: true },
      });
    },
  );

  serialTest(
    "is refused with 403 without pipelines:write, storing nothing",
    async () => {
      const writer = await member("write");
      const body = `Refused ${crypto.randomUUID()}`;

      const { error } = await open(body, writer);

      expect(error?.status).toBe(403);
      expect(
        await getDb()
          .select()
          .from(conversationMessages)
          .where(eq(conversationMessages.body, body)),
      ).toEqual([]);
    },
  );

  serialTest(
    "its worker context has the designer framing; a normal chat's doesn't",
    async () => {
      const designer = await openedOrThrow("Design me a triage pipeline.");
      const designerContext = await h.workerContext(
        designer.taskRunId,
        await claim(designer.taskRunId),
      );
      const designerPrompt = designerContext.agentPrompt.promptText;
      expect(designerPrompt).toContain(
        "You are designing a Scarn pipeline in the web builder for project",
      );
      expect(designerPrompt).toContain("What you deliver is a draft pipeline.");
      expect(designerPrompt).not.toContain("propose them instead");
      expect(designerContext.runtime.repo).toMatchObject({
        gitCredentials: "none",
      });

      const chat = await created();
      const chatContext = await h.workerContext(
        chat.taskRunId,
        await claim(chat.taskRunId),
      );
      const chatPrompt = chatContext.agentPrompt.promptText;
      expect(chatPrompt).toContain(
        "You are answering questions in a Scarn repo conversation",
      );
      expect(chatPrompt).not.toContain("draft pipeline");
    },
  );

  serialTest(
    "a designer chat's first-turn context lists the project catalog; a normal chat's doesn't",
    async () => {
      const { stepKey, pipelineKey, automationKey } = await seedCatalog();

      const designer = await openedOrThrow("Design me a bug triage pipeline.");
      const designerPrompt = (
        await h.workerContext(
          designer.taskRunId,
          await claim(designer.taskRunId),
        )
      ).agentPrompt.promptText;
      expect(designerPrompt).toContain("Project catalog:");
      expect(designerPrompt).toContain(
        `- \`${stepKey}\` (agent, side effects): Triage bug: Labels a bug report. Input: issue*. Result: label.`,
      );
      expect(designerPrompt).toContain(
        `- \`${pipelineKey}\`: Bug triage. Input: issue*.`,
      );
      expect(designerPrompt).toContain(
        `- \`${automationKey}\` (project, disabled): Triage new bugs. Starts: pipeline ${pipelineKey}.`,
      );

      const chat = await created();
      const chatPrompt = (
        await h.workerContext(chat.taskRunId, await claim(chat.taskRunId))
      ).agentPrompt.promptText;
      expect(chatPrompt).not.toContain("Project catalog:");
      expect(chatPrompt).not.toContain(stepKey);
    },
  );
});
