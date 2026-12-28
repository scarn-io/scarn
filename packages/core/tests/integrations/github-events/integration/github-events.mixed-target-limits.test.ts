import { describe, expect, test } from "bun:test";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { uniqueKey } from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../../pipeline-definitions/pipeline-test-support";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";
import { readEventRuleOccupancy } from "@/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";

const { setup, publish, receive, decisions } = createGitHubDispatchHarness();

const schedulerContext = () =>
  createAppContext({
    timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
  });

const mixedFixture = async (
  concurrency = { max: 1, waiting: 2 },
  conversation = false,
) => {
  const fixture = await setup();
  const pipeline = await createPipelineFromDocument(
    fixture.h.apiClient,
    fixture.h.headers,
    fixture.h.projectId,
    singleStepPipelineDocument(uniqueKey("mixed-target"), fixture.step.key),
  );
  const automationKey = await publish(fixture, [
    {
      key: "mixed",
      event: "integrations.github.workflow_run",
      concurrency,
      ...(conversation
        ? { conversation: { key: "event.github.repo.fullName" } }
        : {}),
      next: {
        routes: [
          {
            kind: "step",
            to: fixture.step.key,
            when: {
              path: "event.github.action",
              op: "equal",
              value: "requested",
            },
          },
          { kind: "pipeline", to: pipeline.key },
        ],
      },
    },
  ]);
  const deps = schedulerContext();
  const dispatch = async (kind: "task" | "pipeline") => {
    const id = await receive(fixture.installationId, {
      action: kind === "task" ? "requested" : "completed",
    });
    expect(await processGitHubEvent(id, githubEventProcessingDeps(deps))).toBe(
      "processed",
    );
    const [decision] = await decisions(id);
    if (!decision) throw new Error("Expected dispatch decision");
    return decision;
  };
  const cancel = async (decision: Awaited<ReturnType<typeof dispatch>>) => {
    if (decision.taskId) {
      await unwrapAsync(
        fixture.h.apiClient.api
          .tasks({ taskId: decision.taskId })
          .cancel.post(undefined, { headers: fixture.h.headers }),
      );
    } else if (decision.pipelineRunId) {
      await unwrapAsync(
        fixture.h.apiClient.api["pipeline-executions"]({
          pipelineExecutionId: decision.pipelineRunId,
        }).cancel.put(undefined, { headers: fixture.h.headers }),
      );
    } else {
      throw new Error("Expected cancellable execution");
    }
  };
  const drain = () => drainOutbox(deps, { projectId: fixture.h.projectId });
  const complete = async () => {
    const [claim] = await unwrapAsync(
      fixture.h.apiClient.api["task-runs"].claims.post(
        {
          projectId: fixture.h.projectId,
          workerId: crypto.randomUUID(),
          batchSize: 1,
          leaseDurationSeconds: 30,
        },
        { headers: fixture.h.headers },
      ),
    );
    if (!claim) throw new Error("Expected queued Task");
    await unwrapAsync(
      fixture.h.apiClient.api["task-runs"]({
        taskRunId: claim.task.id,
      }).completions.post(
        {
          claimToken: claim.claimToken,
          status: "succeeded",
          resultJson: {},
          errorJson: null,
        },
        { headers: fixture.h.headers },
      ),
    );
  };
  const occupancy = async () => {
    const automation = await deps.automationRepo.findByKey(
      fixture.h.projectId,
      automationKey,
    );
    if (!automation) throw new Error("Expected automation");
    const [first] = await deps.automationEventRuleRepo.listLiveByAutomationId(
      automation.id,
    );
    if (!first) throw new Error("Expected event rule");
    return getDb().transaction((tx) =>
      readEventRuleOccupancy(
        {
          projectId: fixture.h.projectId,
          eventRuleId: first.id,
          scope: "",
        },
        tx,
      ),
    );
  };
  return { ...fixture, deps, dispatch, cancel, complete, drain, occupancy };
};

describe("GitHub mixed-target owner admission", () => {
  for (const firstKind of ["task", "pipeline"] as const) {
    test(`max and waiting share one budget with ${firstKind} first, including durable cancellation handoff`, async () => {
      const s = await mixedFixture();
      const first = await s.dispatch(firstKind);
      const second = await s.dispatch(
        firstKind === "task" ? "pipeline" : "task",
      );
      const third = await s.dispatch(firstKind);
      const overflow = await s.dispatch("task");
      expect([
        first.outcome,
        second.outcome,
        third.outcome,
        overflow.outcome,
      ]).toEqual(["started", "held", "held", "skipped"]);
      expect(await s.occupancy()).toEqual({ holding: 1, waiting: 2 });
      await s.cancel(first);
      expect(await s.occupancy()).toEqual({ holding: 0, waiting: 2 });
      const pending = await getDb()
        .select()
        .from(outboxMessages)
        .where(
          and(
            eq(outboxMessages.projectId, s.h.projectId),
            eq(outboxMessages.topic, "event-owner.wakeup"),
            eq(outboxMessages.status, "pending"),
          ),
        );
      expect(pending.length).toBeGreaterThan(0);
      expect((await s.drain()).retrying).toBe(0);
      expect(await s.occupancy()).toEqual({ holding: 1, waiting: 1 });
      if (second.pipelineRunId) {
        expect(
          (await s.deps.pipelineRunRepo.load(second.pipelineRunId))?.startedAt,
        ).not.toBeNull();
      } else if (second.taskId) {
        expect((await s.deps.taskRepo.load(second.taskId))?.status).toBe(
          "queued",
        );
      }
      await s.cancel(second);
      await s.drain();
      expect(await s.occupancy()).toEqual({ holding: 1, waiting: 0 });
    });
  }

  test("pending keyed reservations and whole pipelines share the waiting budget", async () => {
    const s = await mixedFixture({ max: 1, waiting: 2 }, true);
    const first = await s.dispatch("task");
    const pending = await s.dispatch("task");
    const pipeline = await s.dispatch("pipeline");
    expect([first.outcome, pending.outcome, pipeline.outcome]).toEqual([
      "started",
      "held",
      "held",
    ]);
    expect(pending.taskId).toBeNull();
    expect(pending.turnId).toBeDefined();
    expect((await s.dispatch("pipeline")).outcome).toBe("skipped");
    expect(await s.occupancy()).toEqual({ holding: 1, waiting: 2 });
    await s.cancel(first);
    await s.drain();
    expect(await s.occupancy()).toEqual({ holding: 1, waiting: 1 });
    if (!pending.turnId) throw new Error("Expected pending turn");
    const turnId = pending.turnId;
    await getDb().transaction(async (tx) => {
      expect(
        await s.deps.standaloneConversationTurnRepo.load(turnId, tx),
      ).toMatchObject({ state: "started" });
    });
  });

  test("Task and pipeline completion both release the next kind's slot", async () => {
    const s = await mixedFixture();
    await s.dispatch("task");
    const pipeline = await s.dispatch("pipeline");
    const task = await s.dispatch("task");
    await s.complete();
    await s.drain();
    if (!pipeline.pipelineRunId || !task.taskId)
      throw new Error("Expected mixed held executions");
    expect(
      (await s.deps.pipelineRunRepo.load(pipeline.pipelineRunId))?.startedAt,
    ).not.toBeNull();
    expect((await s.deps.taskRepo.load(task.taskId))?.status).toBe(
      "waiting_for_concurrency_slot",
    );
    await s.complete();
    await s.drain();
    expect(
      (await s.deps.pipelineRunRepo.load(pipeline.pipelineRunId))?.status,
    ).toBe("succeeded");
    expect((await s.deps.taskRepo.load(task.taskId))?.status).toBe("queued");
    expect(await s.occupancy()).toEqual({ holding: 1, waiting: 0 });
  });

  test("concurrent mixed starts serialize without exceeding either budget", async () => {
    const s = await mixedFixture();
    const arrivals = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        s.dispatch(i % 2 === 0 ? "task" : "pipeline"),
      ),
    );
    expect(
      arrivals.filter((arrival) => arrival.outcome === "started"),
    ).toHaveLength(1);
    expect(
      arrivals.filter((arrival) => arrival.outcome === "held"),
    ).toHaveLength(2);
    expect(
      arrivals.filter((arrival) => arrival.outcome === "skipped"),
    ).toHaveLength(5);
    expect(await s.occupancy()).toEqual({ holding: 1, waiting: 2 });
  }, 30_000);

  test("an expired sending lease recovers the durable release without a kick", async () => {
    const s = await mixedFixture();
    const first = await s.dispatch("task");
    const held = await s.dispatch("pipeline");
    await s.cancel(first);
    const [message] = await getDb()
      .select()
      .from(outboxMessages)
      .where(
        and(
          eq(outboxMessages.projectId, s.h.projectId),
          eq(outboxMessages.topic, "event-owner.wakeup"),
          eq(outboxMessages.status, "pending"),
        ),
      );
    if (!message) throw new Error("Expected durable release message");
    await getDb()
      .update(outboxMessages)
      .set({
        status: "sending",
        attempts: 1,
        claimedUntil: new Date("2026-11-02T08:59:00.000Z"),
      })
      .where(eq(outboxMessages.id, message.id));
    expect((await s.drain()).recovered).toBeGreaterThan(0);
    const recovered = createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-11-02T10:00:00.000Z")),
    });
    const result = await drainOutbox(recovered, { projectId: s.h.projectId });
    expect(result.failed).toBe(0);
    expect(result.retrying).toBe(0);
    expect(await s.occupancy()).toEqual({ holding: 1, waiting: 0 });
    if (!held.pipelineRunId) throw new Error("Expected held pipeline");
    expect(
      (await s.deps.pipelineRunRepo.load(held.pipelineRunId))?.startedAt,
    ).not.toBeNull();
  });

  test("cross-owner same-key named-group handoff never waits for another owner's mutex", async () => {
    const fixture = await setup();
    const group = uniqueKey("cross-owner");
    await unwrapAsync(
      fixture.h.apiClient.api
        .projects({ projectId: fixture.h.projectId })
        ["concurrency-groups"]({ key: group })
        .put(
          { per: "project", max: 1, waiting: 3 },
          { headers: fixture.h.headers },
        ),
    );
    await publish(
      fixture,
      ["first", "second"].map((key, index) => ({
        key,
        event: "integrations.github.workflow_run",
        conversation: { key: { value: "shared-owner-thread" } },
        concurrency: { max: 1, waiting: 2 },
        concurrencyGroups: [group],
        next: {
          routes: [
            {
              kind: "step",
              to: fixture.step.key,
              when: {
                path: "event.github.action",
                op: "equal",
                value: index === 0 ? "requested" : "completed",
              },
            },
            { kind: "skip" },
          ],
        },
      })),
    );
    const deps = schedulerContext();
    const send = async (key: "first" | "second") => {
      const id = await receive(fixture.installationId, {
        action: key === "first" ? "requested" : "completed",
      });
      await processGitHubEvent(id, githubEventProcessingDeps(deps));
      const decision = (await decisions(id)).find(
        (entry) => entry.ruleKey === key,
      );
      if (!decision) throw new Error("Expected owner dispatch");
      return decision;
    };
    const first = await send("first");
    const second = await send("second");
    const third = await send("first");
    if (!first.taskId || !second.turnId || !third.turnId) {
      throw new Error("Expected active Task and two pending keyed turns");
    }
    const secondTurnId = second.turnId;
    const thirdTurnId = third.turnId;
    await Promise.all([
      unwrapAsync(
        fixture.h.apiClient.api
          .tasks({ taskId: first.taskId })
          .cancel.post(undefined, { headers: fixture.h.headers }),
      ),
      send("second"),
    ]);
    const drained = await drainOutbox(deps, { projectId: fixture.h.projectId });
    expect(drained.failed).toBe(0);
    expect(drained.retrying).toBe(0);
    const secondTurn = await getDb().transaction((tx) =>
      deps.standaloneConversationTurnRepo.load(secondTurnId, tx),
    );
    expect(secondTurn?.state).toBe("started");
    expect(
      await getDb().transaction((tx) =>
        deps.standaloneConversationTurnRepo.load(thirdTurnId, tx),
      ),
    ).toMatchObject({ state: "pending" });
    if (!secondTurn?.taskId) throw new Error("Expected FIFO owner handoff");
    await unwrapAsync(
      fixture.h.apiClient.api
        .tasks({ taskId: secondTurn.taskId })
        .cancel.post(undefined, { headers: fixture.h.headers }),
    );
    await drainOutbox(deps, { projectId: fixture.h.projectId });
    expect(
      await getDb().transaction((tx) =>
        deps.standaloneConversationTurnRepo.load(thirdTurnId, tx),
      ),
    ).toMatchObject({ state: "started" });
  }, 30_000);

  test("one rule shares max/waiting across step and pipeline routes", async () => {
    const s = await mixedFixture({ max: 1, waiting: 0 });
    expect(await s.dispatch("task")).toMatchObject({ outcome: "started" });
    expect(await s.dispatch("pipeline")).toMatchObject({
      outcome: "skipped",
      reason: "concurrency_full",
    });
  });
});
