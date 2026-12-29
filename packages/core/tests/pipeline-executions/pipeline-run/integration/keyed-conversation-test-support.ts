import { asc, eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { ObjectStore } from "@/artifacts/object-store";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { unwrapAsync } from "tests/utils";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import {
  createPipelineRunHarness,
  type Claim,
} from "./pipeline-run-test-support";

export const presigningObjectStore: ObjectStore = {
  putObject: () => Promise.resolve({ sizeBytes: 0 }),
  getObject: () => Promise.resolve(null),
  getObjectStream: () => Promise.resolve(null),
  getPresignedGetUrl: (key: string) =>
    Promise.resolve(`https://store.test/get/${key}`),
  getPresignedPutUrl: (key: string) =>
    Promise.resolve(`https://store.test/put/${key}`),
  deleteObject: () => Promise.resolve(),
  headObject: () => Promise.resolve(null),
  deletePrefix: () => Promise.resolve({ deletedCount: 0 }),
  copyObject: () => Promise.resolve(null),
};

const inputSchema = {
  type: "object",
  properties: { thread: { type: "string" } },
  required: ["thread"],
};

/**
 * A pipeline harness for keyed conversations (decisions 5–8 of
 * `docs/plans/slack-mention-pipelines.md`), with helpers to publish keyed
 * pipelines, start runs on a thread key and work their Tasks as a worker.
 */
export const createKeyedConversationHarness = (name: string) => {
  const harness = createPipelineRunHarness(name, {
    objectStore: presigningObjectStore,
  });

  const headers = () => harness.requireSetup().headers;

  const createStep = async () => {
    const { projectId } = harness.requireSetup();
    const created = await unwrapAsync(
      harness.apiClient.api["step-definitions"].post(
        { ...buildAgentStepDefinitionPayload(projectId), maxTurns: 2 },
        { headers: headers() },
      ),
    );
    return { id: parseUuidV7(created.id), key: created.key };
  };

  const publish = async (document: PipelineDocument) => {
    const { projectId } = harness.requireSetup();
    const definition = await createPipelineFromDocument(
      harness.apiClient,
      headers(),
      projectId,
      document,
    );
    return parseUuidV7(definition.id);
  };

  /** One `answer` step keyed by `run.input.thread`. */
  const publishKeyed = async (stepKey: string) =>
    await publish({
      schemaVersion: 1,
      key: harness.uniqueKey("keyed"),
      inputSchema,
      start: { to: "answer", args: { thread: "run.input.thread" } },
      nodes: {
        answer: {
          kind: "step",
          step: stepKey,
          conversation: { key: "run.input.thread" },
          next: { routes: [{ to: "done" }] },
        },
        done: { kind: "succeed" },
      },
    });

  /** `pick` splits (`match: "all"`) into `left` and `right`, both keyed by `run.input.thread`. */
  const publishKeyedLanes = async (pickKey: string, laneKey: string) => {
    const lane = {
      kind: "step" as const,
      step: laneKey,
      conversation: { key: "run.input.thread" },
    };
    return await publish({
      schemaVersion: 1,
      key: harness.uniqueKey("keyed-lanes"),
      inputSchema,
      start: { to: "pick", args: { thread: "run.input.thread" } },
      nodes: {
        pick: {
          kind: "step",
          step: pickKey,
          next: {
            match: "all",
            routes: [
              { to: "left", args: { thread: "run.input.thread" } },
              { to: "right", args: { thread: "run.input.thread" } },
            ],
          },
        },
        left: lane,
        right: lane,
      },
    });
  };

  const start = async (
    pipeline: UuidV7,
    thread: string,
    conversationKey?: string,
  ) => {
    const { projectId, userId } = harness.requireSetup();
    const started = await createPipelineRun(
      {
        projectId,
        pipeline,
        workItemId: null,
        input: { thread },
        conversationKey,
        startedBy: "actor",
      },
      {
        ...harness.appContext,
        userAuthz: harness.appContext.createUserAuthorizationService(userId),
      },
    );
    if (!started.ok) {
      throw started.error;
    }
    return started.value.id;
  };

  const tasksOfRun = async (runId: UuidV7) =>
    await getDb()
      .select({
        id: tasks.id,
        status: tasks.status,
        conversationId: tasks.conversationId,
        previousTaskId: tasks.previousTaskId,
      })
      .from(tasks)
      .where(eq(tasks.pipelineRunId, runId))
      .orderBy(asc(tasks.id));

  const onlyTaskOf = async (runId: UuidV7) => {
    const [task, ...rest] = await tasksOfRun(runId);
    if (!task || rest.length > 0) {
      throw new Error(`Expected one Task on run ${runId}`);
    }
    return task;
  };

  const taskRunRoutes = (claimed: Claim) =>
    harness.apiClient.api["task-runs"]({ taskRunId: claimed.taskId });

  const workerContext = async (claimed: Claim) =>
    await unwrapAsync(
      taskRunRoutes(claimed)["worker-context"].post(
        { claimToken: claimed.claimToken },
        { headers: headers() },
      ),
    );

  /** Claims the queued run of `taskId`; the file's runs are the project's only ones. */
  const claimTask = async (taskId: string): Promise<Claim> => {
    const claims = await harness.claim(null, { batchSize: 10 });
    const [claimed, ...rest] = claims;
    if (!claimed || rest.length > 0) {
      throw new Error(`Expected one claim, got ${String(claims.length)}`);
    }
    const [run] = await getDb()
      .select({ taskId: taskRuns.taskId })
      .from(taskRuns)
      .where(eq(taskRuns.id, claimed.taskId));
    if (run?.taskId !== taskId) {
      throw new Error(`Expected a run of Task ${taskId}`);
    }
    return claimed;
  };

  /** Claims `taskId`'s run and fetches its worker context, as a worker starts. */
  const startTask = async (taskId: string) => {
    const claimed = await claimTask(taskId);
    return { claimed, context: await workerContext(claimed) };
  };

  /** Succeeds `claimed`, saving its agent session; returns the session's key. */
  const succeedWithSession = async (claimed: Claim) => {
    const upload = await unwrapAsync(
      taskRunRoutes(claimed)["session-upload-url"].post(
        { claimToken: claimed.claimToken, sizeBytes: 128 },
        { headers: headers() },
      ),
    );
    await unwrapAsync(
      taskRunRoutes(claimed).completions.post(
        {
          claimToken: claimed.claimToken,
          status: "succeeded",
          resultJson: { status: "completed" },
          errorJson: null,
          sessionObjectKey: upload.objectKey,
          sessionSizeBytes: 128,
        },
        { headers: headers() },
      ),
    );
    return upload.objectKey;
  };

  /**
   * Works every queued run an earlier test left, as a worker would, until
   * none is left: ending a keyed Task can hand its turn to a held visit.
   */
  const drain = async () => {
    for (let round = 0; round < 20; round++) {
      const stale = await harness.claim(null, { batchSize: 10 });
      if (stale.length === 0) {
        return;
      }
      for (const claimed of stale) {
        await workerContext(claimed);
        await harness.complete(claimed, "succeeded");
      }
    }
    throw new Error("Queued runs kept coming");
  };

  const messagesOf = async (conversationId: UuidV7) =>
    await getDb()
      .select({
        authorKind: conversationMessages.authorKind,
        authorUserId: conversationMessages.authorUserId,
        body: conversationMessages.body,
      })
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(asc(conversationMessages.id));

  return {
    harness,
    headers,
    createStep,
    publish,
    publishKeyed,
    publishKeyedLanes,
    start,
    tasksOfRun,
    onlyTaskOf,
    taskRunRoutes,
    startTask,
    succeedWithSession,
    drain,
    messagesOf,
  };
};
