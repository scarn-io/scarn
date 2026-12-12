import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tasks, workItems } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { fixedTimeProvider } from "tests/utils";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { sweepInboundEvents } from "@/integrations/inbound-events/application/sweep-inbound-events";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { projectAutomation } from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { context, setup, publish, receive, decisions, eventRow } =
  createGitHubDispatchHarness();
const sweep = async (id: UuidV7) => {
  const deps = githubEventProcessingDeps(context());
  const row = await eventRow(id);
  if (!row) throw new Error("Expected stored delivery before sweep");
  return sweepInboundEvents(
    { limit: 100 },
    {
      ...deps,
      timeProvider: fixedTimeProvider(new Date(row.receivedAt.getTime() + 180_000)),
      inboundEventRepo: {
        listStaleReceivedIds: async (...args) =>
          (await deps.inboundEventRepo.listStaleReceivedIds(...args)).filter(
            (candidate) => candidate === id,
          ),
      },
      sources: [
        {
          source: "github",
          process: (eventId) =>
            processGitHubEvent(eventId, githubEventProcessingDeps(context())),
        },
      ],
    },
  );
};

describe("GitHub durable dispatch retry", () => {
  test("one project's issue sync failure does not stop either project's raw rule", async () => {
    const first = await setup();
    const second = await setup(first.installationId);
    for (const fixture of [first, second]) {
      await publish(fixture, [
        {
          key: "issue",
          event: "integrations.github.issues",
          next: { routes: [{ kind: "step", to: fixture.step.key }] },
        },
      ]);
    }
    const id = await receive(first.installationId, {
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
    const repo = deps.issueSync.workItemRepo;
    const wrapped = Object.create(repo) as typeof repo;
    wrapped.saveManyIfSourceNewer = (entities, ...args) => {
      if (entities.some((entity) => entity.projectId === first.h.projectId)) {
        return Promise.reject(new Error("first project sync unavailable"));
      }
      return repo.saveManyIfSourceNewer(entities, ...args);
    };
    deps.issueSync.workItemRepo = wrapped;
    expect(await processGitHubEvent(id, deps)).toBe("processed");
    expect((await decisions(id)).map((dispatch) => dispatch.outcome)).toEqual([
      "started",
      "started",
    ]);
    expect(
      await getDb()
        .select()
        .from(workItems)
        .where(eq(workItems.projectId, second.h.projectId)),
    ).toHaveLength(1);
  });

  test("all-transient failures persist a failed decision and sweep retries without duplicate work", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    const deps = githubEventProcessingDeps(context());
    deps.automation.fireRule = {
      ...deps.automation.fireRule,
      stepDefinitionRepo: {
        ...deps.automation.fireRule.stepDefinitionRepo,
        listLatestActiveByKeys: () =>
          Promise.reject(new Error("temporary database outage")),
      },
    };
    expect(await processGitHubEvent(id, deps)).toBe("failed");
    expect(await eventRow(id)).toMatchObject({
      status: "failed",
      reason: "retryable_dispatch",
    });
    expect(await decisions(id)).toMatchObject([
      { outcome: "failed", reason: "retryable_dispatch", taskId: null },
    ]);
    expect((await sweep(id)).processed).toBe(1);
    expect(await eventRow(id)).toMatchObject({
      status: "processed",
      reason: null,
    });
    expect(await decisions(id)).toMatchObject([{ outcome: "started" }]);
    expect((await decisions(id)).length).toBe(1);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("skipped");
  });

  test("mixed success and transient failure is processed and not sweep-retried", async () => {
    const first = await setup();
    const second = await setup(first.installationId);
    await publish(first);
    await publish(second);
    const id = await receive(first.installationId);
    const deps = githubEventProcessingDeps(context());
    const original = deps.automation.fireRule.stepDefinitionRepo;
    deps.automation.fireRule = {
      ...deps.automation.fireRule,
      stepDefinitionRepo: {
        ...original,
        listLatestActiveByKeys: (projectId, ...args) => {
          if (projectId === first.h.projectId)
            return Promise.reject(new Error("first project unavailable"));
          return original.listLatestActiveByKeys(projectId, ...args);
        },
      },
    };
    expect(await processGitHubEvent(id, deps)).toBe("processed");
    expect((await decisions(id)).map((row) => row.outcome).sort()).toEqual([
      "failed",
      "started",
    ]);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("skipped");
    expect(
      await context().inboundEventRepo.listStaleReceivedIds(
        new Date(),
        100,
        undefined,
        "github",
      ),
    ).not.toContain(id);
  });

  test("failure after starting a task rolls effects back and never notifies uncommitted work", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    const notified: string[] = [];
    const appContext = createAppContext({
      workSignal: {
        notify: (projectId) => {
          notified.push(projectId);
          return Promise.resolve();
        },
      },
    });
    const deps = githubEventProcessingDeps(appContext);
    const repo = deps.inboundEventRepo;
    let fail = true;
    const wrapped = Object.create(repo) as typeof repo;
    wrapped.appendDispatch = (...args) => {
      if (fail) {
        fail = false;
        return Promise.reject(
          new Error("crash between effects and dispatch record"),
        );
      }
      return repo.appendDispatch(...args);
    };
    deps.inboundEventRepo = wrapped;
    expect(await processGitHubEvent(id, deps)).toBe("failed");
    expect(
      await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.projectId, fixture.h.projectId)),
    ).toHaveLength(0);
    expect(notified).toEqual([]);
    expect(await decisions(id)).toMatchObject([
      { outcome: "failed", reason: "retryable_dispatch" },
    ]);
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(appContext)),
    ).toBe("processed");
    expect(
      await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.projectId, fixture.h.projectId)),
    ).toHaveLength(1);
    expect(notified).toEqual([fixture.h.projectId]);
  });

  test("a rule removed before retry becomes a terminal skipped decision", async () => {
    const fixture = await setup();
    const key = await publish(fixture);
    const id = await receive(fixture.installationId);
    const deps = githubEventProcessingDeps(context());
    deps.automation.fireRule = {
      ...deps.automation.fireRule,
      stepDefinitionRepo: {
        ...deps.automation.fireRule.stepDefinitionRepo,
        listLatestActiveByKeys: () =>
          Promise.reject(new Error("temporary failure")),
      },
    };
    expect(await processGitHubEvent(id, deps)).toBe("failed");
    await fixture.h.publish(
      projectAutomation(key, [
        {
          key: "replacement",
          event: "integrations.github.issues",
          next: { routes: [{ kind: "skip" }] },
        },
      ]),
    );
    expect(
      await processGitHubEvent(id, githubEventProcessingDeps(context())),
    ).toBe("processed");
    expect(await decisions(id)).toMatchObject([
      { ruleKey: "workflow", outcome: "skipped", reason: "rule_removed" },
    ]);
  });

  test("a stored but never scheduled workflow delivery is recovered by sweep", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    await sweep(id);
    expect(await eventRow(id)).toMatchObject({ status: "processed" });
    expect(await decisions(id)).toMatchObject([{ outcome: "started" }]);
  });
});
