import { afterEach } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import {
  inboundEvents,
  pipelineGraphVersionSteps,
  projects,
  standaloneConversationTurns,
  stepDefinitions,
} from "@/lib/db/schema";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
} from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";

export const createGitHubDispatchHarness = () => {
  const eventIds: UuidV7[] = [];
  const projectIds: UuidV7[] = [];
  const context = () =>
    createAppContext({
      slackAppConfig: () => null,
      workItemEvents: () => ({
        created: () => Promise.resolve(),
        closed: () => Promise.resolve(),
        labelsAdded: () => Promise.resolve(),
        mayHaveBecomeReady: () => Promise.resolve(),
      }),
    });
  afterEach(async () => {
    if (eventIds.length) {
      await getDb()
        .delete(inboundEvents)
        .where(inArray(inboundEvents.id, eventIds.splice(0)));
    }
    if (projectIds.length) {
      await getDb()
        .delete(standaloneConversationTurns)
        .where(inArray(standaloneConversationTurns.projectId, projectIds));
      await getDb()
        .delete(pipelineGraphVersionSteps)
        .where(
          inArray(
            pipelineGraphVersionSteps.stepDefinitionId,
            getDb()
              .select({ id: stepDefinitions.id })
              .from(stepDefinitions)
              .where(inArray(stepDefinitions.projectId, projectIds)),
          ),
        );
      await getDb()
        .delete(projects)
        .where(inArray(projects.id, projectIds.splice(0)));
    }
  });
  const setup = async (
    installationId = String(Math.floor(Math.random() * 1e12)),
  ) => {
    const h = await createRunnerHarness("github-dispatch");
    projectIds.push(h.projectId);
    await context().projectIntegrationRepo.create(
      GitHubAppProjectIntegration.rehydrate({
        id: createUuidV7(),
        projectId: h.projectId,
        installationId,
        scope: { repos: [{ id: 999, fullName: "matched/repository" }] },
        status: "active",
        lastSyncedAt: null,
        lastError: null,
        firstSyncHorizonDays: null,
      }),
    );
    const step = await h.createStep("github", {
      inputSchemaJson: {
        type: "object",
        properties: {
          title: { type: "string" },
          repo: { type: "string" },
          delivery: { type: "string" },
          raw: { type: "object" },
        },
      },
    });
    return { h, step, installationId };
  };
  const publish = async (
    { h, step }: Awaited<ReturnType<typeof setup>>,
    rules: Record<string, unknown>[] = [
      {
        key: "workflow",
        event: "integrations.github.workflow_run",
        concurrency: { max: 1, waiting: 1 },
        next: {
          routes: [
            {
              kind: "step",
              to: step.key,
              args: {
                title: "event.payload.workflow_run.name",
                repo: "event.github.repo.fullName",
                delivery: "event.github.deliveryId",
                raw: "event.payload.provider_extension",
              },
            },
          ],
        },
      },
    ],
    enabled = true,
  ) => {
    const key = uniqueKey("github");
    await h.publish(projectAutomation(key, rules));
    if (enabled) await h.enable(key);
    return key;
  };
  const receive = async (
    installationId: string,
    options: {
      event?: string;
      action?: string;
      payload?: Record<string, unknown>;
    } = {},
  ) => {
    const id = createUuidV7();
    eventIds.push(id);
    const event = options.event ?? "workflow_run";
    const action = options.action ?? "completed";
    const payload = options.payload ?? {
      action,
      installation: { id: Number(installationId) },
      repository: { id: 999, full_name: "untrusted/rename" },
      workflow_run: { name: "CI" },
      provider_extension: { untouched: ["yes", 42] },
    };
    await context().inboundEventRepo.insertIfNew({
      id,
      source: "github",
      externalId: id,
      type: event,
      schemaVersion: 1,
      payloadJson: {
        event,
        action,
        installationId,
        repo: { id: 999, fullName: "untrusted/rename" },
        payload,
      },
      status: "received",
      reason: null,
      receivedAt: new Date(),
      processedAt: null,
    });
    return id;
  };
  const decisions = (id: UuidV7) =>
    getDb().transaction((tx) =>
      context().inboundEventRepo.listDispatches(id, tx),
    );
  const eventRow = async (id: UuidV7) =>
    (
      await getDb().select().from(inboundEvents).where(eq(inboundEvents.id, id))
    )[0];
  return { context, setup, publish, receive, decisions, eventRow };
};
