/**
 * A Slack thread owns the runs its mentions start (decisions 11, 12 and 19
 * of `docs/plans/slack-mention-pipelines.md`): one run started and up to 10
 * held per thread, the oldest held one starting when the open one ends, and
 * the run showing as started by the Slack integration.
 */
import { describe, expect } from "bun:test";
import { slackThreadPermalink } from "@/common/contracts/started-by";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  pipelineGraphs,
  projectIntegrations,
  slackInstallations,
} from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { SLACK_THREAD_RUN_LIMIT } from "@/pipeline-executions/pipeline-run/application/run-admission";
import {
  startNoWorkItemPipeline,
  type StartNoWorkItemPipelineResult,
} from "@/pipeline-executions/pipeline-run/application/start-no-work-item-pipeline";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";

const NOW = new Date("2026-11-02T09:00:00.000Z");
const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });
const CHANNEL = "C0GENERAL";

/** A project with a single-step pipeline, an automation and a Slack integration. */
const setUp = async (label: string) => {
  const h = await createRunnerHarness(label);
  const step = await h.createStep("answer");
  const pipeline = await h.createPipeline(step);
  const key = uniqueKey("mentions");
  await h.publish(
    projectAutomation(key, [
      {
        key: "nightly",
        event: "schedule",
        cron: "0 2 * * *",
        next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
      },
    ]),
  );
  const automation = await appContext.automationRepo.findByKey(
    h.projectId,
    key,
  );
  if (!automation) {
    throw new Error(`No automation ${key}`);
  }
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
  await getDb()
    .insert(projectIntegrations)
    .values({
      id: integrationId,
      projectId: h.projectId,
      kind: "slack",
      slackInstallationId: installationId,
      externalScopeJson: {
        teamId,
        channels: [{ channelId: CHANNEL, name: "general" }],
      },
      schemaVersion: 1,
    });
  const threadKey = () => ({
    teamId,
    channelId: CHANNEL,
    threadTs: `1765300000.${crypto.randomUUID()}`,
  });
  const newThread = async () => {
    const key = threadKey();
    const thread = await getDb().transaction(
      async (tx) =>
        await appContext.slackThreadRepo.findOrCreate(
          { ...key, slackIntegrationId: integrationId },
          tx,
        ),
    );
    return { id: thread.id, ...key };
  };
  return {
    h,
    pipelineKey: pipeline.key,
    automationId: automation.id,
    integrationId,
    newThread,
  };
};

type Setup = Awaited<ReturnType<typeof setUp>>;

const startCommand = (setup: Setup, threadId: UuidV7, pipelineKey: string) => ({
  projectId: setup.h.projectId,
  pipelineKey,
  input: {},
  owner: { slackThreadId: threadId },
  limit: SLACK_THREAD_RUN_LIMIT,
  starter: {
    automationId: setup.automationId,
    slack: { threadId, eventId: `Ev${crypto.randomUUID()}` },
  },
});

const mention = async (
  setup: Setup,
  threadId: UuidV7,
  pipelineKey = setup.pipelineKey,
) =>
  await getDb().transaction(
    async (tx) =>
      await startNoWorkItemPipeline(
        startCommand(setup, threadId, pipelineKey),
        appContext,
        tx,
      ),
  );

const runIdOf = (result: StartNoWorkItemPipelineResult): UuidV7 => {
  if (result.outcome !== "started" && result.outcome !== "held") {
    throw new Error(`Expected a run, got ${JSON.stringify(result)}`);
  }
  return result.run.id;
};

const runOf = async (h: RunnerHarness, pipelineExecutionId: UuidV7) =>
  await unwrapAsync(
    h.apiClient.api["pipeline-executions"]({ pipelineExecutionId }).get({
      headers: h.headers,
    }),
  );

/** Claims and succeeds the project's only queued step Task, ending its run. */
const succeedRun = async (h: RunnerHarness) => {
  const [claimed] = await unwrapAsync(
    h.apiClient.api["task-runs"].claims.post(
      {
        projectId: h.projectId,
        workerId: `slack-thread-${crypto.randomUUID()}`,
        batchSize: 1,
        leaseDurationSeconds: 30,
      },
      { headers: h.headers },
    ),
  );
  if (!claimed) {
    throw new Error("Expected a claim");
  }
  await unwrapAsync(
    h.apiClient.api["task-runs"]({
      taskRunId: claimed.task.id,
    }).completions.post(
      {
        claimToken: claimed.claimToken,
        status: "succeeded",
        resultJson: {},
        errorJson: null,
      },
      { headers: h.headers },
    ),
  );
};

const expectHeld = async (h: RunnerHarness, runId: UuidV7) => {
  expect(await runOf(h, runId)).toMatchObject({
    runStatus: "active",
    startedAt: null,
    visits: [],
  });
};

describe("Slack thread → pipeline run admission", () => {
  concurrentTest(
    "the first mention starts, the next ten are held, the twelfth is skipped; another thread isn't limited",
    async () => {
      const setup = await setUp("slack-thread-limit");
      const thread = await setup.newThread();

      const first = await mention(setup, thread.id);
      expect(first.outcome).toBe("started");
      const held: UuidV7[] = [];
      for (let index = 0; index < 10; index += 1) {
        const result = await mention(setup, thread.id);
        expect(result.outcome).toBe("held");
        held.push(runIdOf(result));
      }
      await expectHeld(setup.h, held[0] as UuidV7);
      expect(await mention(setup, thread.id)).toEqual({
        outcome: "skipped",
        heldBy: [runIdOf(first), ...held],
      });

      const other = await setup.newThread();
      expect((await mention(setup, other.id)).outcome).toBe("started");
    },
  );

  concurrentTest(
    "the oldest held run starts when the open one ends",
    async () => {
      const setup = await setUp("slack-thread-promote");
      const thread = await setup.newThread();
      const first = runIdOf(await mention(setup, thread.id));
      const second = runIdOf(await mention(setup, thread.id));
      const third = runIdOf(await mention(setup, thread.id));
      await expectHeld(setup.h, second);

      await succeedRun(setup.h);

      expect((await runOf(setup.h, first)).status).toBe("succeeded");
      const promoted = await runOf(setup.h, second);
      expect(promoted.startedAt).not.toBeNull();
      expect(promoted.visits).toHaveLength(1);
      await expectHeld(setup.h, third);
    },
  );

  concurrentTest(
    "admits in the transaction that found or created the thread",
    async () => {
      const setup = await setUp("slack-thread-same-tx");
      const { id, ...key } = await setup.newThread();
      const result = await getDb().transaction(async (tx) => {
        const found = await appContext.slackThreadRepo.findOrCreate(
          { ...key, slackIntegrationId: setup.integrationId },
          tx,
        );
        expect(found.id).toBe(id);
        return await startNoWorkItemPipeline(
          startCommand(setup, found.id, setup.pipelineKey),
          appContext,
          tx,
        );
      });
      expect(result.outcome).toBe("started");
    },
  );

  concurrentTest(
    "a run started from Slack keeps its thread and event, has no user, and shows the Slack start",
    async () => {
      const setup = await setUp("slack-thread-display");
      const thread = await setup.newThread();
      const runId = runIdOf(await mention(setup, thread.id));

      const stored = await appContext.pipelineRunRepo.load(runId);
      expect(stored).toMatchObject({
        startedBySlackThreadId: thread.id,
        triggeredByUserId: null,
        startedByAutomationId: setup.automationId,
      });
      expect(stored?.startedBySlackEventId).toStartWith("Ev");

      const startedBy = {
        kind: "integration" as const,
        integrationId: setup.integrationId,
        provider: "slack",
        slack: {
          senderName: null,
          channelId: CHANNEL,
          channelName: "general",
          permalink: slackThreadPermalink(thread),
        },
      };
      expect((await runOf(setup.h, runId)).startedBy).toEqual(startedBy);

      const listed = await unwrapAsync(
        setup.h.apiClient.api["pipeline-executions"].get({
          query: { projectId: setup.h.projectId },
          headers: setup.h.headers,
        }),
      );
      expect(listed.items.find((run) => run.id === runId)?.startedBy).toEqual(
        startedBy,
      );

      const page = await unwrapAsync(
        setup.h.apiClient.api
          .projects({ projectId: setup.h.projectId })
          .runs.get({ query: {}, headers: setup.h.headers }),
      );
      expect(page.runs.find((run) => run.id === runId)?.startedBy).toEqual(
        startedBy,
      );
    },
  );

  concurrentTest(
    "a pipeline with no current version fails without creating a run",
    async () => {
      const setup = await setUp("slack-thread-no-version");
      const thread = await setup.newThread();
      const key = `unpublished_${crypto.randomUUID().slice(0, 8)}`;
      await getDb().insert(pipelineGraphs).values({
        id: createUuidV7(),
        projectId: setup.h.projectId,
        key,
        name: "Unpublished",
      });

      expect(await mention(setup, thread.id, key)).toMatchObject({
        outcome: "failed",
        error: { code: "PIPELINE_GRAPH_NO_CURRENT_VERSION" },
      });
      expect(
        await appContext.pipelineRunRepo.listOpenBySlackThreadId(
          thread.id,
          getDb(),
        ),
      ).toEqual([]);
    },
  );

  concurrentTest("an unknown pipeline key fails", async () => {
    const setup = await setUp("slack-thread-no-pipeline");
    const thread = await setup.newThread();
    expect(await mention(setup, thread.id, "no_such_pipeline")).toMatchObject({
      outcome: "failed",
      error: { code: "AUTOMATION_PIPELINE_NOT_FOUND" },
    });
  });
});
