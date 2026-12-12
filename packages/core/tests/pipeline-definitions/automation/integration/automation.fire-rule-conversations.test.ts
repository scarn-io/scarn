import { describe, expect } from "bun:test";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { CoreValidationError } from "@/lib/errors";
import { fireRule } from "@/pipeline-definitions/automation/application/fire-rule";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { drainOutbox } from "tests/support/drain-outbox";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
} from "./automation-runner-test-support";
import { fireEventRuleTarget } from "../event-rule-ownership-test-support";

describe("rule-level standalone conversations", () => {
  concurrentTest(
    "returns durable held turns and skips owner overflow",
    async () => {
      const h = await createRunnerHarness("fire-rule-conversation");
      const step = await h.createStep("event");
      const key = uniqueKey("events");
      const target = { kind: "step" as const, to: step.key };
      await h.publish(
        projectAutomation(key, [
          {
            key: "issue",
            event: "integrations.github.issues",
            concurrency: { max: 1, waiting: 1 },
            next: { routes: [target] },
          },
        ]),
      );
      const deps = createAppContext();
      const automation = await deps.automationRepo.findByKey(h.projectId, key);
      if (!automation) throw new Error("Expected automation");
      const [rule] = await deps.automationEventRuleRepo.listLiveByAutomationId(
        automation.id,
      );
      if (!rule) throw new Error("Expected rule");
      const owner = {
        projectId: h.projectId,
        automationId: automation.id,
        eventRuleId: rule.id,
        concurrency: rule.concurrency,
        concurrencyGroupKeys: rule.concurrencyGroupKeys,
        conversation: { key: "event.payload.issue.title" },
      };
      const event = {
        event: "integrations.github.issues" as const,
        github: {
          event: "issues" as const,
          action: "opened",
          deliveryId: "delivery-1",
          repo: { id: 42, fullName: "scarn/platform" },
        },
        payload: { issue: { title: "Fix signup" } },
      };
      const first = await fireEventRuleTarget(owner, target, event);
      const held = await fireEventRuleTarget(owner, target, event);
      const skipped = await fireEventRuleTarget(owner, target, event);
      expect(first).toMatchObject({ outcome: "started", pipelineRunId: null });
      expect(held).toMatchObject({
        outcome: "held",
        taskId: null,
        pipelineRunId: null,
      });
      expect(skipped).toMatchObject({
        outcome: "skipped",
        reason: "concurrency_full",
      });
      if (
        first.outcome !== "started" ||
        held.outcome !== "held" ||
        !first.taskId ||
        !held.turnId
      ) {
        throw new Error("Expected started Task and held standalone turn");
      }
      expect(first.turnId).toBeDefined();
      await unwrapAsync(
        h.apiClient.api
          .tasks({ taskId: first.taskId })
          .cancel.post(undefined, { headers: h.headers }),
      );
      const turnId = held.turnId;
      await drainOutbox(
        createAppContext({
          timeProvider: fixedTimeProvider(new Date("2026-11-02T09:00:00.000Z")),
        }),
        { projectId: h.projectId },
      );
      await getDb().transaction(async (tx) => {
        const next = await deps.standaloneConversationTurnRepo.load(turnId, tx);
        expect(next).toMatchObject({ state: "started" });
        expect(next?.taskId).not.toBeNull();
      });
      const refusingTasks = new Proxy(deps.taskRepo, {
        get(target, key) {
          if (key === "create") {
            return () => {
              throw new CoreValidationError(
                "Step cannot start",
                "TEST_TURN_START_FAILED",
              );
            };
          }
          return Reflect.get(target, key) as unknown;
        },
      });
      const failed = await getDb().transaction(
        async (tx) =>
          await fireRule(
            {
              projectId: h.projectId,
              automationId: automation.id,
              eventRule: {
                eventRuleId: rule.id,
                concurrency: rule.concurrency,
                concurrencyGroupKeys: rule.concurrencyGroupKeys,
              },
              conversation: { key: { value: "failed-start" } },
            },
            target,
            event,
            { ...deps, taskRepo: refusingTasks },
            tx,
          ),
      );
      expect(failed).toMatchObject({
        outcome: "failed",
        reason: "TEST_TURN_START_FAILED",
      });
    },
  );
});
