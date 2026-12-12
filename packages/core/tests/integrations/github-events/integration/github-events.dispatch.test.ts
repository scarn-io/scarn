import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { standaloneConversationTurns, tasks, workItems } from "@/lib/db/schema";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createAppContext } from "@/lib/di";
import { drainOutbox } from "tests/support/drain-outbox";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { projectDeliverySchema } from "@/integrations/inbound-events/contracts/project-delivery-contracts";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { sweepInboundEvents } from "@/integrations/inbound-events/application/sweep-inbound-events";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { uniqueKey } from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../../pipeline-definitions/pipeline-test-support";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { context, setup, publish, receive, decisions, eventRow } =
  createGitHubDispatchHarness();

describe("GitHub raw rule dispatch", () => {
  test("fresh harness deliveries remain owned by their explicit processor, not concurrent sweeps", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    const deps = githubEventProcessingDeps(context());
    const swept: string[] = [];
    await sweepInboundEvents(
      { limit: 100 },
      {
        ...deps,
        inboundEventRepo: {
          listStaleReceivedIds: async (...args) =>
            (await deps.inboundEventRepo.listStaleReceivedIds(...args)).filter(
              (candidate) => candidate === id,
            ),
        },
        sources: [
          {
            source: "github",
            process: async (eventId) => {
              swept.push(eventId);
              return processGitHubEvent(eventId, deps);
            },
          },
        ],
      },
    );
    expect(swept).toEqual([]);
    expect(await processGitHubEvent(id, deps)).toBe("processed");
    expect(await decisions(id)).toMatchObject([{ outcome: "started" }]);
  });

  test("workflow_run resolves args and automation identity; same delivery is a no-op", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    const deps = githubEventProcessingDeps(context());
    expect(await processGitHubEvent(id, deps)).toBe("processed");
    const [dispatch] = await decisions(id);
    expect(dispatch).toMatchObject({ outcome: "started", ruleKey: "workflow" });
    if (!dispatch?.taskId) throw new Error("Expected dispatched task");
    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, dispatch.taskId));
    expect(task).toMatchObject({
      projectId: fixture.h.projectId,
      workItemId: null,
      startedByUserId: null,
      startedByAutomationId: dispatch.automationId,
      inputJson: {
        title: "CI",
        repo: "matched/repository",
        delivery: id,
        raw: { untouched: ["yes", 42] },
      },
    });
    expect((await eventRow(id))?.payloadJson).toMatchObject({
      payload: { repository: { full_name: "untrusted/rename" } },
    });
    expect(await processGitHubEvent(id, deps)).toBe("skipped");
    expect(await decisions(id)).toEqual([dispatch]);
  });

  test("two rules fire, first route wins, miss records skipped, disabled automation does not fire", async () => {
    const fixture = await setup();
    const route = { kind: "step", to: fixture.step.key };
    await publish(fixture, [
      {
        key: "one",
        event: "integrations.github.workflow_run",
        next: { routes: [route, route] },
      },
      {
        key: "two",
        event: "integrations.github.workflow_run",
        next: { routes: [route] },
      },
      {
        key: "miss",
        event: "integrations.github.workflow_run",
        next: {
          routes: [
            {
              ...route,
              when: {
                path: "event.github.action",
                op: "equal",
                value: "requested",
              },
            },
          ],
        },
      },
    ]);
    await publish(
      fixture,
      [
        {
          key: "disabled",
          event: "integrations.github.workflow_run",
          next: { routes: [route] },
        },
      ],
      false,
    );
    const id = await receive(fixture.installationId);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect(
      (await decisions(id))
        .map(({ ruleKey, outcome, reason }) => ({ ruleKey, outcome, reason }))
        .sort((a, b) => (a.ruleKey ?? "").localeCompare(b.ruleKey ?? "")),
    ).toEqual([
      { ruleKey: "miss", outcome: "skipped", reason: "no_target" },
      { ruleKey: "one", outcome: "started", reason: null },
      { ruleKey: "two", outcome: "started", reason: null },
    ]);
  });

  test("rule concurrency starts, waits, then records overflow", async () => {
    const fixture = await setup();
    await publish(fixture);
    for (const outcome of ["started", "held", "skipped"]) {
      const id = await receive(fixture.installationId);
      await processGitHubEvent(id, githubEventProcessingDeps(context()));
      expect((await decisions(id))[0]).toMatchObject({
        outcome,
        reason: outcome === "skipped" ? "concurrency_full" : null,
      });
    }
  });

  test("one delivery independently dispatches into two matching projects", async () => {
    const first = await setup();
    const second = await setup(first.installationId);
    await publish(first);
    await publish(second);
    const id = await receive(first.installationId);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect((await decisions(id)).map((row) => row.projectId).sort()).toEqual(
      [first.h.projectId, second.h.projectId].sort(),
    );
    expect(
      (await decisions(id)).every((row) => row.outcome === "started"),
    ).toBe(true);
  });

  test("no matching project is processed without a dispatch", async () => {
    const id = await receive("unmapped-installation");
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect(await eventRow(id)).toMatchObject({
      status: "processed",
      reason: "no_matching_project",
    });
    expect(await decisions(id)).toEqual([]);
  });

  test("issues opened synchronizes the work item before firing its raw rule", async () => {
    const fixture = await setup();
    await publish(fixture, [
      {
        key: "issue",
        event: "integrations.github.issues",
        next: {
          routes: [
            {
              kind: "step",
              to: fixture.step.key,
              args: { title: "event.payload.issue.title" },
            },
          ],
        },
      },
    ]);
    const id = await receive(fixture.installationId, {
      event: "issues",
      action: "opened",
      payload: {
        issue: {
          id: 1,
          node_id: "I_1",
          number: 42,
          title: "Issue first",
          body: "raw",
          html_url: "https://github.com/matched/repository/issues/42",
          state: "open",
          labels: [],
          assignees: [],
          created_at: "2026-07-01T00:00:00Z",
          updated_at: "2026-07-01T00:00:00Z",
        },
      },
    });
    const deps = githubEventProcessingDeps(context());
    let observedWorkItem = false;
    const original = deps.automation.fireRule.stepDefinitionRepo;
    deps.automation.fireRule = {
      ...deps.automation.fireRule,
      stepDefinitionRepo: {
        ...original,
        listLatestActiveByKeys: async (...args) => {
          observedWorkItem =
            (
              await getDb()
                .select()
                .from(workItems)
                .where(eq(workItems.projectId, fixture.h.projectId))
            ).length === 1;
          return original.listLatestActiveByKeys(...args);
        },
      },
    };
    expect(await processGitHubEvent(id, deps)).toBe("processed");
    expect(observedWorkItem).toBe(true);
    expect((await decisions(id))[0]?.outcome).toBe("started");
  });

  test("pipeline dispatch passes conversation and resolved args through fireRule", async () => {
    const fixture = await setup();
    const pipeline = await createPipelineFromDocument(
      fixture.h.apiClient,
      fixture.h.headers,
      fixture.h.projectId,
      {
        ...singleStepPipelineDocument(
          uniqueKey("github-pipeline"),
          fixture.step.key,
        ),
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" } },
        },
      },
    );
    await publish(fixture, [
      {
        key: "pipeline",
        event: "integrations.github.workflow_run",
        conversation: { key: { value: "github:branch:main" } },
        next: {
          routes: [
            {
              kind: "pipeline",
              to: pipeline.key,
              args: { title: "event.payload.workflow_run.name" },
            },
          ],
        },
      },
    ]);
    const id = await receive(fixture.installationId);
    await processGitHubEvent(id, githubEventProcessingDeps(context()));
    const [dispatch] = await decisions(id);
    expect(dispatch).toMatchObject({ outcome: "started", taskId: null });
    if (!dispatch?.pipelineRunId)
      throw new Error("Expected dispatched pipeline");
    expect(
      await context().pipelineRunRepo.load(dispatch.pipelineRunId),
    ).toMatchObject({
      inputJson: { title: "CI" },
      conversationKey: "github:branch:main",
      startedByAutomationId: dispatch.automationId,
    });
  });

  test("oversized args are terminal per-rule failures, not sweep retries", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId, {
      payload: { workflow_run: { name: "x".repeat(256 * 1024) } },
    });
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect(await decisions(id)).toMatchObject([
      { outcome: "failed", reason: "ARGS_TOO_LARGE" },
    ]);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("skipped");
  });

  test("standalone conversation dispatch links its queued turn, promotes the task, and never requeues on replay", async () => {
    const fixture = await setup();
    await publish(fixture, [
      {
        key: "conversation",
        event: "integrations.github.workflow_run",
        conversation: { key: { value: "github:workflow:main" } },
        concurrency: { max: 2, waiting: 1 },
        next: { routes: [{ kind: "step", to: fixture.step.key }] },
      },
    ]);
    const first = await receive(fixture.installationId);
    const second = await receive(fixture.installationId);
    expect(
      await processGitHubEvent(first, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect(
      await processGitHubEvent(second, githubEventProcessingDeps(context())),
    ).toBe("processed");
    const [started] = await decisions(first);
    expect(started).toMatchObject({ outcome: "started" });
    if (!started?.taskId) throw new Error("Expected first standalone task");
    const [held] = await decisions(second);
    expect(held).toMatchObject({ outcome: "held", taskId: null });
    expect(held?.turnId).toBeTruthy();
    const projectDeliveries =
      await context().inboundEventRepo.listProjectDeliveries(
        fixture.h.projectId,
        { github: [], slack: [] },
        { limit: 30, offset: 0 },
      );
    const queuedDelivery = projectDeliveries.items.find(
      (item) => item.id === second,
    );
    expect(
      projectDeliverySchema.parse(queuedDelivery).dispatches[0],
    ).toMatchObject({ outcome: "held", turnId: held?.turnId, taskId: null });
    expect(
      await context().inboundEventRepo.listProjectDeliveries(
        createUuidV7(),
        { github: [], slack: [] },
        { limit: 30, offset: 0 },
      ),
    ).toMatchObject({ items: [] });
    expect(
      await processGitHubEvent(second, githubEventProcessingDeps(context())),
    ).toBe("skipped");
    await unwrapAsync(
      fixture.h.apiClient.api
        .tasks({ taskId: started.taskId })
        .cancel.post(undefined, { headers: fixture.h.headers }),
    );
    await drainOutbox(
      createAppContext({
        timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
      }),
      { projectId: fixture.h.projectId },
    );
    const [promoted] = await decisions(second);
    expect(promoted).toMatchObject({
      outcome: "started",
      turnId: held?.turnId,
    });
    expect(promoted?.taskId).toBeTruthy();
    expect(
      await processGitHubEvent(second, githubEventProcessingDeps(context())),
    ).toBe("skipped");
    expect(
      await getDb()
        .select()
        .from(standaloneConversationTurns)
        .where(eq(standaloneConversationTurns.projectId, fixture.h.projectId)),
    ).toHaveLength(2);
  });
});
