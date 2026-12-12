import { expect, test } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { CoreValidationError } from "@/lib/errors";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { drainOutbox } from "tests/support/drain-outbox";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { uniqueKey } from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../../pipeline-definitions/pipeline-test-support";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { setup, publish, receive, decisions } = createGitHubDispatchHarness();

test("oldest eligible mixed work skips a blocked named group, and a non-event release wakes it", async () => {
  const fixture = await setup();
  const group = uniqueKey("owner-eligibility");
  await unwrapAsync(
    fixture.h.apiClient.api
      .projects({ projectId: fixture.h.projectId })
      ["concurrency-groups"]({ key: group })
      .put(
        { per: "project", max: 1, waiting: 10 },
        { headers: fixture.h.headers },
      ),
  );
  const grouped = await fixture.h.createStep("grouped", {
    concurrencyGroups: [group],
  });
  const createPipeline = (stepKey: string) =>
    createPipelineFromDocument(
      fixture.h.apiClient,
      fixture.h.headers,
      fixture.h.projectId,
      singleStepPipelineDocument(uniqueKey("eligibility"), stepKey),
    );
  const groupedPipeline = await createPipeline(grouped.key);
  const freePipeline = await createPipeline(fixture.step.key);
  const blocker = await unwrapAsync(
    fixture.h.apiClient.api["pipeline-executions"].post(
      {
        projectId: fixture.h.projectId,
        pipelineDefinitionId: parseUuidV7(groupedPipeline.id),
      },
      { headers: fixture.h.headers },
    ),
  );
  await publish(fixture, [
    {
      key: "mixed",
      event: "integrations.github.workflow_run",
      concurrency: { max: 1, waiting: 2 },
      next: {
        routes: [
          {
            kind: "step",
            to: grouped.key,
            when: {
              path: "event.github.action",
              op: "equal",
              value: "requested",
            },
          },
          { kind: "pipeline", to: freePipeline.key },
        ],
      },
    },
  ]);
  const deps = createAppContext({
    timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
  });
  const dispatch = async (task = false) => {
    const id = await receive(fixture.installationId, {
      action: task ? "requested" : "completed",
    });
    expect(await processGitHubEvent(id, githubEventProcessingDeps(deps))).toBe(
      "processed",
    );
    const [decision] = await decisions(id);
    if (!decision) throw new Error("Expected dispatch");
    return decision;
  };
  const cancelRun = async (id: string) => {
    await unwrapAsync(
      fixture.h.apiClient.api["pipeline-executions"]({
        pipelineExecutionId: id,
      }).cancel.put(undefined, { headers: fixture.h.headers }),
    );
    const drained = await drainOutbox(deps, { projectId: fixture.h.projectId });
    expect(drained.retrying).toBe(0);
    expect(drained.failed).toBe(0);
  };
  const first = await dispatch();
  const blocked = await dispatch(true);
  const eligible = await dispatch();
  expect([first.outcome, blocked.outcome, eligible.outcome]).toEqual([
    "started",
    "held",
    "held",
  ]);
  if (!first.pipelineRunId || !eligible.pipelineRunId || !blocked.taskId) {
    throw new Error("Expected mixed executions");
  }
  await cancelRun(first.pipelineRunId);
  expect((await deps.taskRepo.load(blocked.taskId))?.status).toBe(
    "waiting_for_concurrency_slot",
  );
  expect(
    (await deps.pipelineRunRepo.load(eligible.pipelineRunId))?.startedAt,
  ).not.toBeNull();
  await cancelRun(eligible.pipelineRunId);
  expect((await dispatch(true)).outcome).toBe("held");
  expect((await dispatch(true)).outcome).toBe("skipped");
  await cancelRun(blocker.id);
  expect((await deps.taskRepo.load(blocked.taskId))?.status).toBe("queued");
}, 30_000);

test("failed deferred startup releases named reservations and durably wakes another owner", async () => {
  const fixture = await setup();
  const group = uniqueKey("failed-reservation");
  await unwrapAsync(
    fixture.h.apiClient.api
      .projects({ projectId: fixture.h.projectId })
      ["concurrency-groups"]({ key: group })
      .put(
        { per: "project", max: 1, waiting: 2 },
        { headers: fixture.h.headers },
      ),
  );
  const grouped = await fixture.h.createStep("reserved", {
    concurrencyGroups: [group],
  });
  await publish(
    fixture,
    ["writer", "bad", "waiting"].map((key, index) => ({
      key,
      event: "integrations.github.workflow_run",
      concurrency: { max: 1, waiting: 2 },
      ...(index < 2
        ? { conversation: { key: { value: "startup-failure" } } }
        : {}),
      next: {
        routes: [
          {
            kind: "step",
            to: index === 0 ? fixture.step.key : grouped.key,
            when: {
              path: "event.github.action",
              op: "equal",
              value: ["requested", "in_progress", "completed"][index],
            },
          },
          { kind: "skip" },
        ],
      },
    })),
  );
  const deps = createAppContext({
    timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
  });
  const dispatch = async (action: string, ruleKey: string) => {
    const id = await receive(fixture.installationId, { action });
    expect(await processGitHubEvent(id, githubEventProcessingDeps(deps))).toBe(
      "processed",
    );
    const decision = (await decisions(id)).find(
      (entry) => entry.ruleKey === ruleKey,
    );
    if (!decision) throw new Error("Expected dispatch decision");
    return decision;
  };
  const writer = await dispatch("requested", "writer");
  const bad = await dispatch("in_progress", "bad");
  const waiting = await dispatch("completed", "waiting");
  expect([writer.outcome, bad.outcome, waiting.outcome]).toEqual([
    "started",
    "held",
    "held",
  ]);
  if (!writer.taskId || !bad.turnId || !waiting.taskId) {
    throw new Error(
      "Expected writer, pending reservation and waiting real Task",
    );
  }
  const turnId = bad.turnId;
  const turn = await getDb().transaction((tx) =>
    deps.standaloneConversationTurnRepo.load(turnId, tx),
  );
  if (!turn) throw new Error("Expected stored pending turn");
  const failing = createAppContext({
    timeProvider: deps.timeProvider,
    taskRepo: new Proxy(deps.taskRepo, {
      get(target, key) {
        if (key === "create") {
          return (...args: Parameters<typeof target.create>) => {
            if (args[0].startedByEventRuleId === turn.startedByEventRuleId) {
              throw new CoreValidationError(
                "Cannot start",
                "TEST_DEFERRED_START_FAILED",
              );
            }
            return target.create(...args);
          };
        }
        return Reflect.get(target, key) as unknown;
      },
    }),
  });
  await unwrapAsync(
    fixture.h.apiClient.api
      .tasks({ taskId: writer.taskId })
      .cancel.post(undefined, { headers: fixture.h.headers }),
  );
  const drained = await drainOutbox(failing, {
    projectId: fixture.h.projectId,
  });
  expect(drained.failed).toBe(0);
  expect(drained.retrying).toBe(0);
  expect(
    await getDb().transaction((tx) =>
      deps.standaloneConversationTurnRepo.load(turnId, tx),
    ),
  ).toMatchObject({ state: "skipped", reason: "TEST_DEFERRED_START_FAILED" });
  expect((await deps.taskRepo.load(waiting.taskId))?.status).toBe("queued");
}, 30_000);
