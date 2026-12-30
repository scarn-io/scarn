import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { createGitHubEventReceiveAdapter } from "@/integrations/github-events/application/github-event-receive-adapter";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import checkRunRerequested from "../fixtures/webhooks/check-run-rerequested.json";
import checkRunRerequestedFork from "../fixtures/webhooks/check-run-rerequested-fork.json";
import checkSuiteRequested from "../fixtures/webhooks/check-suite-requested.json";
import checkSuiteRequestedFork from "../fixtures/webhooks/check-suite-requested-fork.json";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { context, setup, publish, receive, decisions } =
  createGitHubDispatchHarness();

const cases = [
  {
    name: "check_suite requested",
    event: "check_suite",
    payload: checkSuiteRequested,
    suitePath: "event.payload.check_suite",
    headSha: checkSuiteRequested.check_suite.head_sha,
    headBranch: "master",
  },
  {
    name: "check_suite requested, fork",
    event: "check_suite",
    payload: checkSuiteRequestedFork,
    suitePath: "event.payload.check_suite",
    headSha: checkSuiteRequestedFork.check_suite.head_sha,
    headBranch: null,
  },
  {
    name: "check_run rerequested",
    event: "check_run",
    payload: checkRunRerequested,
    suitePath: "event.payload.check_run.check_suite",
    headSha: checkRunRerequested.check_run.head_sha,
    headBranch: "master",
  },
  {
    name: "check_run rerequested, fork",
    event: "check_run",
    payload: checkRunRerequestedFork,
    suitePath: "event.payload.check_run.check_suite",
    headSha: checkRunRerequestedFork.check_run.head_sha,
    headBranch: null,
  },
];

describe("GitHub check event dispatch", () => {
  test.each(cases)(
    "$name starts the matching rule with the payload's refs",
    async ({ event, payload, suitePath, headSha, headBranch }) => {
      const fixture = await setup();
      await publish(fixture, [
        {
          key: "checks",
          event: `integrations.github.${event}`,
          next: {
            routes: [
              {
                kind: "step",
                to: fixture.step.key,
                when: {
                  path: "event.github.action",
                  op: "equal",
                  value: payload.action,
                },
                args: {
                  title: `event.payload.${event}.head_sha`,
                  repo: "event.payload.repository.owner.login",
                  delivery: "event.payload.repository.name",
                  raw: suitePath,
                },
              },
            ],
          },
        },
      ]);
      const id = await receive(fixture.installationId, {
        event,
        action: payload.action,
        payload,
      });
      expect(
        await processGitHubEvent(id, githubEventProcessingDeps(context())),
      ).toBe("processed");
      const [dispatch] = await decisions(id);
      expect(dispatch).toMatchObject({ outcome: "started", ruleKey: "checks" });
      if (!dispatch?.taskId) throw new Error("Expected dispatched task");
      const [task] = await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.id, dispatch.taskId));
      expect(task?.inputJson).toMatchObject({
        title: headSha,
        repo: "acme",
        delivery: "repo",
        raw: { head_branch: headBranch, pull_requests: [] },
      });
    },
  );

  test.each(cases)("$name passes webhook intake", ({ event, payload }) => {
    const rawBody = JSON.stringify(payload);
    expect(
      createGitHubEventReceiveAdapter({ secret: "unused" }).identify({
        rawBody,
        signatureHeader: null,
        eventHeader: event,
        deliveryHeader: "delivery-1",
      }),
    ).toMatchObject({
      kind: "accepted",
      value: { event, action: payload.action, repo: { id: 999 }, payload },
    });
  });
});
