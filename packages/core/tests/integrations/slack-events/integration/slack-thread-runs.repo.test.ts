/**
 * Storage for Slack threads that own pipeline runs (Phase 5 of
 * `docs/plans/slack-mention-pipelines.md`) against real Postgres: a thread
 * is found or created without a conversation, a run keeps its Slack thread
 * and mention, and an inbound event's outcome keeps its run.
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { receiveSlackInboundEvent } from "@/integrations/slack-events/domain/slack-inbound-event";
import { SlackInboundEventTestRepo } from "tests/integrations/support/slack-inbound-event-repo";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import { DrizzleSlackThreadRepo } from "@/integrations/slack-events/infra/drizzle-slack-thread-repo";
import { getDb } from "@/lib/db";
import {
  projectIntegrations,
  projects,
  slackInstallations,
  slackThreads,
} from "@/lib/db/schema";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { DrizzlePipelineRunRepo } from "@/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-repo";
import { seedPipeline } from "tests/pipeline-executions/project-runs/integration/project-runs-test-support";

const threadRepo = new DrizzleSlackThreadRepo();
const runRepo = new DrizzlePipelineRunRepo();
const eventRepo = new SlackInboundEventTestRepo();

const seedSlackProject = async () => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Slack thread runs project",
      slug: `slack-thread-runs-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  const installationId = createUuidV7();
  const teamId = `T${installationId}`;
  await getDb().insert(slackInstallations).values({
    id: installationId,
    teamId,
    botUserId: "U0BOT",
    appId: "A0APP",
    status: "revoked",
  });
  const integrationId = createUuidV7();
  await getDb().insert(projectIntegrations).values({
    id: integrationId,
    projectId,
    kind: "slack",
    slackInstallationId: installationId,
    externalScopeJson: {},
    schemaVersion: 1,
  });
  return { projectId, teamId, integrationId };
};

const threadKey = (teamId: string) => ({
  teamId,
  channelId: "C0GENERAL",
  threadTs: `1765300000.${crypto.randomUUID()}`,
});

describe("Slack thread runs storage", () => {
  test("findOrCreate inserts a thread without a conversation once", async () => {
    const { teamId, integrationId } = await seedSlackProject();
    const key = threadKey(teamId);

    const created = await getDb().transaction(
      async (tx) =>
        await threadRepo.findOrCreate(
          { ...key, slackIntegrationId: integrationId },
          tx,
        ),
    );
    expect(created).toMatchObject({
      ...key,
      slackIntegrationId: integrationId,
      ackTs: null,
    });

    const found = await getDb().transaction(
      async (tx) =>
        await threadRepo.findOrCreate(
          { ...key, slackIntegrationId: integrationId },
          tx,
        ),
    );
    expect(found).toEqual(created);
    expect(await threadRepo.findByKey(key)).toEqual(created);
  });

  test("concurrent findOrCreate calls for one thread return the same row", async () => {
    const { teamId, integrationId } = await seedSlackProject();
    const key = threadKey(teamId);
    const threads = await Promise.all(
      [1, 2, 3].map(
        async () =>
          await getDb().transaction(
            async (tx) =>
              await threadRepo.findOrCreate(
                { ...key, slackIntegrationId: integrationId },
                tx,
              ),
          ),
      ),
    );
    expect(new Set(threads.map((thread) => thread.id)).size).toBe(1);
    const rows = await getDb()
      .select({ id: slackThreads.id })
      .from(slackThreads)
      .where(eq(slackThreads.threadTs, key.threadTs));
    expect(rows).toHaveLength(1);
  });

  test("a run round-trips its Slack thread and mention event", async () => {
    const { projectId, teamId, integrationId } = await seedSlackProject();
    const pipeline = await seedPipeline(projectId, "Slack thread runs");
    const thread = await getDb().transaction(
      async (tx) =>
        await threadRepo.findOrCreate(
          { ...threadKey(teamId), slackIntegrationId: integrationId },
          tx,
        ),
    );
    const run = PipelineRunEntity.create({
      projectId,
      workItemId: null,
      pipelineGraphId: pipeline.id,
      pipelineGraphVersionId: pipeline.versionId,
      status: "active",
      inputJson: {},
      startedBySlackThreadId: thread.id,
      startedBySlackEventId: "Ev0EXAMPLE",
    });

    await runRepo.create(run);
    const loaded = await runRepo.load(run.id);

    expect(loaded?.startedBySlackThreadId).toBe(thread.id);
    expect(loaded?.startedBySlackEventId).toBe("Ev0EXAMPLE");
  });

  test("an inbound event's outcome keeps its pipeline run", async () => {
    const { projectId, teamId } = await seedSlackProject();
    const pipeline = await seedPipeline(projectId, "Slack event runs");
    const run = PipelineRunEntity.create({
      projectId,
      workItemId: null,
      pipelineGraphId: pipeline.id,
      pipelineGraphVersionId: pipeline.versionId,
      status: "active",
      inputJson: {},
    });
    await runRepo.create(run);
    const event = receiveSlackInboundEvent({
      eventId: `Ev${createUuidV7()}`,
      teamId,
      payload: {
        type: "app_mention",
        channel: "C0GENERAL",
        ts: "1765300000.000100",
        threadTs: null,
        text: "<@U0BOT> hello",
        user: "U0EXAMPLE2",
        botId: null,
        eventTs: "1765300000.000100",
        revokedBotUserIds: null,
      },
      receivedAt: new Date(),
    });
    await eventRepo.insertIfNew(event);

    await getDb().transaction(async (tx) => {
      const sharedRepo = new DrizzleInboundEventRepo();
      await sharedRepo.appendDispatch(
        event.id,
        {
          projectId,
          automationId: null,
          ruleKey: null,
          outcome: "started",
          reason: "run_held",
          taskId: null,
          pipelineRunId: run.id,
        },
        new Date(),
        tx,
      );
      await sharedRepo.finish(
        event.id,
        { status: "processed", reason: "run_held" },
        new Date(),
        tx,
      );
    });

    expect(await eventRepo.findByEventId(event.eventId)).toMatchObject({
      status: "started",
      reason: "run_held",
      pipelineRunId: run.id,
    });
  });
});
