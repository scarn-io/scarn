/**
 * The daily pipeline-run prune (decision 16 of
 * `docs/plans/pipelines-without-work-items.md`) against real Postgres: runs
 * that ended over 30 days ago go with their step Tasks; open runs, recently
 * ended runs and runs a Task outside them continues stay.
 *
 * The prune deletes across every project while other test files write runs,
 * so the clock sits in 1990: only runs that ended before that are old enough
 * to prune, and only this file writes those. Storage sweeps are recorded in
 * memory, so the sweep tests never see them due.
 */
import { describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import { getDb } from "@/lib/db";
import {
  conversations,
  nodeVisits,
  pipelineRuns,
  projectIntegrations,
  projects,
  slackInstallations,
  slackThreads,
  taskRuns,
  tasks,
  userNotifications,
} from "@/lib/db/schema";
import { DrizzleConversationRepo } from "@/conversations/conversation/infra/drizzle-conversation-repo";
import { DrizzleSlackThreadRepo } from "@/integrations/slack-events/infra/drizzle-slack-thread-repo";
import { DrizzleUserNotificationRepo } from "@/notifications/user-notification/infra/drizzle-user-notification-repo";
import { prunePipelineRuns } from "@/pipeline-executions/pipeline-run-retention/application/prune-pipeline-runs";
import { DrizzlePipelineRunRepo } from "@/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-repo";
import type { StorageSweepRepo } from "@/tasks/storage-sweep/application/storage-sweep-repo";
import type { SweptRun } from "@/tasks/storage-sweep/domain/storage-sweep";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { fixedTimeProvider } from "tests/utils";
import { seedPipeline } from "../../project-runs/integration/project-runs-test-support";

const NOW = new Date("1990-01-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

const seedProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Prune pipeline runs project",
      slug: `prune-pipeline-runs-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const seedRun = async (input: {
  projectId: UuidV7;
  pipeline: { id: UuidV7; versionId: UuidV7 };
  completedAt: Date | null;
  slackThreadId?: UuidV7;
}) => {
  const id = createUuidV7();
  await getDb()
    .insert(pipelineRuns)
    .values({
      id,
      projectId: input.projectId,
      workItemId: null,
      pipelineGraphId: input.pipeline.id,
      pipelineGraphVersionId: input.pipeline.versionId,
      status: input.completedAt ? "succeeded" : "active",
      inputJson: {},
      startedBySlackThreadId: input.slackThreadId ?? null,
      startedAt: daysAgo(60),
      completedAt: input.completedAt,
      createdAt: daysAgo(60),
      updatedAt: input.completedAt ?? daysAgo(60),
    });
  await getDb()
    .insert(userNotifications)
    .values({
      id: createUuidV7(),
      projectId: input.projectId,
      pipelineExecutionId: id,
      kind: "blocked",
      audience: "assignee",
      title: "Blocked",
      body: "The run is blocked",
      source: "system",
      createdAt: daysAgo(60),
      updatedAt: daysAgo(60),
    });
  return id;
};

/** A step Task of `runId` with one Task run, its visit and a notification. */
const seedStepTask = async (input: {
  projectId: UuidV7;
  runId: UuidV7 | null;
  previousTaskId?: UuidV7;
  conversationId?: UuidV7;
}) => {
  const taskId = createUuidV7();
  await getDb()
    .insert(tasks)
    .values({
      id: taskId,
      projectId: input.projectId,
      pipelineRunId: input.runId,
      conversationId: input.conversationId ?? null,
      previousTaskId: input.previousTaskId ?? null,
      kind: "agent",
      prompt: "Do the step.",
      status: "succeeded",
      schemaVersion: 1,
      createdAt: daysAgo(60),
      updatedAt: daysAgo(60),
    });
  const taskRunId = createUuidV7();
  await getDb()
    .insert(taskRuns)
    .values({
      id: taskRunId,
      taskId,
      turn: 1,
      attempt: 1,
      projectId: input.projectId,
      status: "succeeded",
      startedAt: daysAgo(60),
    });
  if (input.runId) {
    await getDb()
      .insert(nodeVisits)
      .values({
        id: createUuidV7(),
        pipelineRunId: input.runId,
        nodeId: "review",
        nodeKind: "step",
        transitionJson: { kind: "start", index: 0 },
        schemaVersion: 1,
        status: "succeeded",
        inputJson: {},
        taskId,
        createdAt: daysAgo(60),
      });
  }
  await getDb()
    .insert(userNotifications)
    .values({
      id: createUuidV7(),
      projectId: input.projectId,
      taskId,
      kind: "blocked",
      audience: "assignee",
      title: "Blocked",
      body: "The step is blocked",
      source: "system",
      createdAt: daysAgo(60),
      updatedAt: daysAgo(60),
    });
  return { taskId, taskRunId };
};

const seedConversation = async (projectId: UuidV7) => {
  const id = createUuidV7();
  await getDb().insert(conversations).values({
    id,
    projectId,
    status: "idle",
  });
  return id;
};

const seedSlackIntegration = async (projectId: UuidV7) => {
  const installationId = createUuidV7();
  await getDb()
    .insert(slackInstallations)
    .values({
      id: installationId,
      teamId: `T${installationId}`,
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
  return integrationId;
};

const seedSlackThread = async (
  slackIntegrationId: UuidV7,
  createdAgoDays: number,
) => {
  const id = createUuidV7();
  await getDb()
    .insert(slackThreads)
    .values({
      id,
      teamId: "T0EXAMPLE",
      channelId: "C0GENERAL",
      threadTs: `1765300000.${id}`,
      slackIntegrationId,
      createdAt: daysAgo(createdAgoDays),
    });
  return id;
};

const pruneDeps = () => ({
  pipelineRunRepo: new DrizzlePipelineRunRepo(),
  taskRunRepo: new DrizzleTaskRunRepo(fixedTimeProvider(NOW)),
  userNotificationRepo: new DrizzleUserNotificationRepo(),
  conversationRepo: new DrizzleConversationRepo(),
  slackThreadRepo: new DrizzleSlackThreadRepo(),
  storageSweepRepo: {
    schedule: () => Promise.resolve(),
  } as unknown as StorageSweepRepo,
  objectStore: new InMemoryObjectStore(),
  timeProvider: fixedTimeProvider(NOW),
});

const existing = async (
  table:
    typeof pipelineRuns | typeof tasks | typeof taskRuns | typeof slackThreads,
  ids: UuidV7[],
) =>
  new Set(
    (
      await getDb()
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, ids))
    ).map((row) => row.id),
  );

describe("pipeline run prune", () => {
  test("deletes a run ended 31 days ago with its step Tasks and keeps open and recent runs", async () => {
    const projectId = await seedProject();
    const pipeline = await seedPipeline(projectId, "Prune");

    const oldRun = await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(31),
    });
    const conversationId = await seedConversation(projectId);
    const firstStep = await seedStepTask({
      projectId,
      runId: oldRun,
      conversationId,
    });
    const rerunStep = await seedStepTask({
      projectId,
      runId: oldRun,
      previousTaskId: firstStep.taskId,
      conversationId,
    });

    const openRun = await seedRun({ projectId, pipeline, completedAt: null });
    const openStep = await seedStepTask({ projectId, runId: openRun });
    const recentRun = await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(29),
    });
    const recentStep = await seedStepTask({ projectId, runId: recentRun });

    const continuedRun = await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(45),
    });
    const continuedConversationId = await seedConversation(projectId);
    const continuedStep = await seedStepTask({
      projectId,
      runId: continuedRun,
      conversationId: continuedConversationId,
    });
    const followUp = await seedStepTask({
      projectId,
      runId: null,
      previousTaskId: continuedStep.taskId,
      conversationId: continuedConversationId,
    });

    const swept: SweptRun[] = [];
    const storageSweepRepo: Pick<StorageSweepRepo, "schedule"> = {
      schedule: (runs) => {
        swept.push(...runs);
        return Promise.resolve();
      },
    };
    const objectStore = new InMemoryObjectStore();
    const staleKey = `step-executions/${firstStep.taskRunId}/log.ndjson`;
    await objectStore.putObject({ key: staleKey, body: "x" });

    const result = await prunePipelineRuns({
      pipelineRunRepo: new DrizzlePipelineRunRepo(),
      taskRunRepo: new DrizzleTaskRunRepo(fixedTimeProvider(NOW)),
      userNotificationRepo: new DrizzleUserNotificationRepo(),
      conversationRepo: new DrizzleConversationRepo(),
      slackThreadRepo: new DrizzleSlackThreadRepo(),
      storageSweepRepo: storageSweepRepo as StorageSweepRepo,
      objectStore,
      timeProvider: fixedTimeProvider(NOW),
      batchSize: 1,
    });

    expect(result.deleted).toBeGreaterThanOrEqual(1);
    const runs = await existing(pipelineRuns, [
      oldRun,
      openRun,
      recentRun,
      continuedRun,
    ]);
    expect([...runs].sort()).toEqual([openRun, recentRun, continuedRun].sort());
    const keptTasks = [
      openStep.taskId,
      recentStep.taskId,
      continuedStep.taskId,
      followUp.taskId,
    ];
    const remainingTasks = await existing(tasks, [
      firstStep.taskId,
      rerunStep.taskId,
      ...keptTasks,
    ]);
    expect([...remainingTasks].sort()).toEqual([...keptTasks].sort());
    expect(
      await existing(taskRuns, [firstStep.taskRunId, rerunStep.taskRunId]),
    ).toEqual(new Set());

    expect(
      swept
        .filter((run) => run.projectId === projectId)
        .map((run) => run.taskRunId)
        .sort(),
    ).toEqual([firstStep.taskRunId, rerunStep.taskRunId].sort());
    expect(await objectStore.getObject(staleKey)).toBeNull();

    expect(
      await getDb()
        .select({ id: conversations.id })
        .from(conversations)
        .where(inArray(conversations.id, [conversationId])),
    ).toEqual([]);
    const notifications = await getDb()
      .select({
        taskId: userNotifications.taskId,
        pipelineExecutionId: userNotifications.pipelineExecutionId,
      })
      .from(userNotifications)
      .where(inArray(userNotifications.projectId, [projectId]));
    for (const notification of notifications) {
      expect(notification.pipelineExecutionId).not.toBe(oldRun);
      expect([firstStep.taskId, rerunStep.taskId]).not.toContain(
        notification.taskId,
      );
    }
    expect(notifications).toHaveLength(7);

    const again = await prunePipelineRuns({
      pipelineRunRepo: new DrizzlePipelineRunRepo(),
      taskRunRepo: new DrizzleTaskRunRepo(fixedTimeProvider(NOW)),
      userNotificationRepo: new DrizzleUserNotificationRepo(),
      conversationRepo: new DrizzleConversationRepo(),
      slackThreadRepo: new DrizzleSlackThreadRepo(),
      storageSweepRepo: storageSweepRepo as StorageSweepRepo,
      objectStore,
      timeProvider: fixedTimeProvider(NOW),
    });
    expect(again).toEqual({ deleted: 0, batches: 0 });
  });

  test("deletes a Slack thread with its last run once it is over 30 days old", async () => {
    const projectId = await seedProject();
    const pipeline = await seedPipeline(projectId, "Prune Slack");
    const integrationId = await seedSlackIntegration(projectId);

    const lastRunThread = await seedSlackThread(integrationId, 60);
    const prunedRun = await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(31),
      slackThreadId: lastRunThread,
    });
    const busyThread = await seedSlackThread(integrationId, 60);
    await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(31),
      slackThreadId: busyThread,
    });
    const keptRun = await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(29),
      slackThreadId: busyThread,
    });
    const youngThread = await seedSlackThread(integrationId, 20);
    await seedRun({
      projectId,
      pipeline,
      completedAt: daysAgo(31),
      slackThreadId: youngThread,
    });

    await prunePipelineRuns(pruneDeps());

    expect(await existing(pipelineRuns, [prunedRun, keptRun])).toEqual(
      new Set([keptRun]),
    );
    expect(
      await existing(slackThreads, [lastRunThread, busyThread, youngThread]),
    ).toEqual(new Set([busyThread, youngThread]));
  });
});
