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
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";
import { readEventRuleOccupancy } from "@/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";

const { setup, publish, receive, decisions } = createGitHubDispatchHarness();

const keyedFixture = async (
  kind: "step" | "pipeline",
  rule: {
    concurrency: Record<string, unknown>;
    conversation?: Record<string, unknown>;
  },
) => {
  const fixture = await setup();
  const pipeline = await createPipelineFromDocument(
    fixture.h.apiClient,
    fixture.h.headers,
    fixture.h.projectId,
    singleStepPipelineDocument(uniqueKey("keyed"), fixture.step.key),
  );
  const automationKey = await publish(fixture, [
    {
      key: "keyed",
      event: "integrations.github.workflow_run",
      ...rule,
      next: {
        routes: [
          { kind, to: kind === "step" ? fixture.step.key : pipeline.key },
        ],
      },
    },
  ]);
  const deps = createAppContext({
    timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
  });
  const dispatch = async (workflow: string) => {
    const id = await receive(fixture.installationId, {
      payload: {
        action: "completed",
        installation: { id: Number(fixture.installationId) },
        repository: { id: 999, full_name: "untrusted/rename" },
        workflow_run: { name: workflow },
      },
    });
    expect(await processGitHubEvent(id, githubEventProcessingDeps(deps))).toBe(
      "processed",
    );
    const [decision] = await decisions(id);
    if (!decision) throw new Error("Expected dispatch decision");
    return decision;
  };
  const end = async (decision: Awaited<ReturnType<typeof dispatch>>) => {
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
      throw new Error("Expected an execution to end");
    }
    expect(
      (await drainOutbox(deps, { projectId: fixture.h.projectId })).retrying,
    ).toBe(0);
  };
  const occupancy = async (scope: string) => {
    const automation = await deps.automationRepo.findByKey(
      fixture.h.projectId,
      automationKey,
    );
    if (!automation) throw new Error("Expected automation");
    const [owner] = await deps.automationEventRuleRepo.listLiveByAutomationId(
      automation.id,
    );
    if (!owner) throw new Error("Expected event rule");
    return getDb().transaction((tx) =>
      readEventRuleOccupancy(
        { projectId: fixture.h.projectId, eventRuleId: owner.id, scope },
        tx,
      ),
    );
  };
  const started = async (decision: Awaited<ReturnType<typeof dispatch>>) => {
    if (decision.pipelineRunId) {
      return (
        (await deps.pipelineRunRepo.load(decision.pipelineRunId))?.startedAt !==
        null
      );
    }
    if (decision.taskId) {
      return (
        (await deps.taskRepo.load(decision.taskId))?.status !==
        "waiting_for_concurrency_slot"
      );
    }
    if (decision.turnId) {
      const turnId = decision.turnId;
      return (
        (
          await getDb().transaction((tx) =>
            deps.standaloneConversationTurnRepo.load(turnId, tx),
          )
        )?.state === "started"
      );
    }
    throw new Error("Expected an execution");
  };
  return { dispatch, end, occupancy, started };
};

const byWorkflow = "event.payload.workflow_run.name";

describe("GitHub keyed event-rule admission", () => {
  for (const kind of ["step", "pipeline"] as const) {
    test(`${kind}: two keys under one rule run at the same time`, async () => {
      const s = await keyedFixture(kind, {
        concurrency: { max: 1, waiting: 1, key: byWorkflow },
      });
      const ci = await s.dispatch("CI");
      const deploy = await s.dispatch("Deploy");
      expect([ci.outcome, deploy.outcome]).toEqual(["started", "started"]);
      expect(await s.occupancy("CI")).toEqual({ holding: 1, waiting: 0 });
      expect(await s.occupancy("Deploy")).toEqual({ holding: 1, waiting: 0 });
      expect(await s.occupancy("")).toEqual({ holding: 0, waiting: 0 });
    });

    test(`${kind}: one key holds its second run, skips overflow and promotes on end`, async () => {
      const s = await keyedFixture(kind, {
        concurrency: { max: 1, waiting: 1, key: byWorkflow },
      });
      const first = await s.dispatch("CI");
      const held = await s.dispatch("CI");
      const overflow = await s.dispatch("CI");
      const other = await s.dispatch("Deploy");
      expect([first.outcome, held.outcome, overflow.outcome, other.outcome]).toEqual(
        ["started", "held", "skipped", "started"],
      );
      expect(overflow.reason).toBe("concurrency_full");
      expect(await s.occupancy("CI")).toEqual({ holding: 1, waiting: 1 });
      await s.end(first);
      expect(await s.started(held)).toBe(true);
      expect(await s.occupancy("CI")).toEqual({ holding: 1, waiting: 0 });
      expect(await s.occupancy("Deploy")).toEqual({ holding: 1, waiting: 0 });
    });
  }

  test("a rule without key limits the whole rule", async () => {
    const s = await keyedFixture("pipeline", {
      concurrency: { max: 1, waiting: 1 },
    });
    const first = await s.dispatch("CI");
    const second = await s.dispatch("Deploy");
    const third = await s.dispatch("Lint");
    expect([first.outcome, second.outcome, third.outcome]).toEqual([
      "started",
      "held",
      "skipped",
    ]);
    expect(await s.occupancy("")).toEqual({ holding: 1, waiting: 1 });
    await s.end(first);
    expect(await s.started(second)).toBe(true);
  });

  test("a key that differs from the conversation key limits by its own value", async () => {
    const s = await keyedFixture("step", {
      concurrency: { max: 1, waiting: 1, key: { value: "shared" } },
      conversation: { key: byWorkflow },
    });
    const first = await s.dispatch("CI");
    const second = await s.dispatch("Deploy");
    expect([first.outcome, second.outcome]).toEqual(["started", "held"]);
    expect(await s.occupancy("shared")).toEqual({ holding: 1, waiting: 1 });
    await s.end(first);
    expect(await s.started(second)).toBe(true);
  });

  for (const [name, key] of [
    ["missing", "event.payload.missing"],
    ["non-string", "event.payload.installation.id"],
    ["empty", { value: "" }],
    ["blank", { value: "  " }],
    ["too long", { value: "k".repeat(257) }],
  ] as const) {
    test(`a ${name} key fails the fire without falling back to the rule-wide limit`, async () => {
      const s = await keyedFixture("pipeline", {
        concurrency: { max: 1, waiting: 1, key },
      });
      expect(await s.dispatch("CI")).toMatchObject({
        outcome: "failed",
        reason: "AUTOMATION_CONCURRENCY_KEY_INVALID",
      });
      expect(await s.occupancy("")).toEqual({ holding: 0, waiting: 0 });
    });
  }

  test("a key at the length limit admits", async () => {
    const s = await keyedFixture("pipeline", {
      concurrency: { max: 1, waiting: 1, key: { value: "k".repeat(256) } },
    });
    expect((await s.dispatch("CI")).outcome).toBe("started");
    expect(await s.occupancy("k".repeat(256))).toEqual({
      holding: 1,
      waiting: 0,
    });
  });
});
