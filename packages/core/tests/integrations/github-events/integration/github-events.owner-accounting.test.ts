import { describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automationEventRules, tasks } from "@/lib/db/schema";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import {
  lockEventRuleAdmission,
  readEventRuleAdmissionLimit,
  readEventRuleOccupancy,
  tryLockEventRuleAdmission,
  type EventRuleAdmissionOwner,
} from "@/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import { tryLockConcurrencyGroup } from "@/tasks/task/infra/drizzle-task-memberships";
import { githubEventProcessingDeps } from "@scarn/api/http/routes/github-integration";
import { unwrapAsync } from "tests/utils";
import { uniqueKey } from "../../../pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../../pipeline-definitions/pipeline-test-support";
import { createGitHubDispatchHarness } from "./github-dispatch-test-support";

const { context, setup, publish, receive, decisions } =
  createGitHubDispatchHarness();

const ownerOfDispatch = async (
  eventId: Parameters<typeof decisions>[0],
): Promise<EventRuleAdmissionOwner> => {
  const [dispatch] = await decisions(eventId);
  if (!dispatch?.automationId) throw new Error("Missing dispatch owner");
  const [rule] = await getDb()
    .select()
    .from(automationEventRules)
    .where(
      and(
        eq(automationEventRules.automationId, dispatch.automationId),
        eq(automationEventRules.key, dispatch.ruleKey ?? ""),
      ),
    );
  if (!rule) throw new Error("Missing rule");
  return {
    projectId: dispatch.projectId,
    eventRuleId: parseUuidV7(rule.id),
    scope: "",
  };
};

describe("event rule shared accounting primitives (not admission enforcement)", () => {
  test("counts standalone Tasks and active/held pipelines once, excluding pipeline children", async () => {
    const fixture = await setup();
    const pipeline = await createPipelineFromDocument(
      fixture.h.apiClient,
      fixture.h.headers,
      fixture.h.projectId,
      singleStepPipelineDocument(uniqueKey("accounting"), fixture.step.key),
    );
    await publish(fixture, [
      {
        key: "mixed",
        event: "integrations.github.workflow_run",
        concurrency: { max: 2, waiting: 2 },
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
    const events = [];
    for (const action of [
      "requested",
      "completed",
      "requested",
      "completed",
      "requested",
      "completed",
    ]) {
      const id = await receive(fixture.installationId, { action });
      events.push(id);
      expect(
        await processGitHubEvent(id, githubEventProcessingDeps(context())),
      ).toBe("processed");
    }
    const first = events[0];
    if (!first) throw new Error("Missing event");
    const owner = await ownerOfDispatch(first);
    const dispatched = (
      await Promise.all(events.map((id) => decisions(id)))
    ).flat();
    const expected = {
      holding: dispatched.filter((row) => row.outcome === "started").length,
      waiting: dispatched.filter((row) => row.outcome === "held").length,
    };
    await getDb().transaction(async (tx) => {
      await lockEventRuleAdmission(owner, tx);
      expect(await readEventRuleOccupancy(owner, tx)).toEqual(expected);
      const [dispatch] = await decisions(first);
      if (!dispatch?.taskId) throw new Error("Missing Task");
      expect(
        await readEventRuleOccupancy(owner, tx, {
          taskIds: [dispatch.taskId],
        }),
      ).toEqual({ ...expected, holding: expected.holding - 1 });
      expect(
        await readEventRuleOccupancy(
          { ...owner, eventRuleId: createUuidV7() },
          tx,
        ),
      ).toEqual({ holding: 0, waiting: 0 });
    });
    const pipelineEvent = events[1];
    if (!pipelineEvent) throw new Error("Missing pipeline event");
    const [pipelineDispatch] = await decisions(pipelineEvent);
    if (!pipelineDispatch?.pipelineRunId) throw new Error("Missing pipeline");
    const children = await getDb()
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.pipelineRunId, pipelineDispatch.pipelineRunId));
    expect(children.length).toBeGreaterThan(0);
  });

  test("counts keyed reservations, not started intent rows; transfer exclusions and cancellation release", async () => {
    const fixture = await setup();
    await publish(fixture, [
      {
        key: "keyed",
        event: "integrations.github.workflow_run",
        conversation: { key: { value: "accounting:keyed" } },
        concurrency: { max: 2, waiting: 2 },
        next: { routes: [{ kind: "step", to: fixture.step.key }] },
      },
    ]);
    const events = [];
    for (let i = 0; i < 4; i++) {
      const id = await receive(fixture.installationId);
      events.push(id);
      await processGitHubEvent(id, githubEventProcessingDeps(context()));
    }
    const [first, second] = events;
    if (!first || !second) throw new Error("Missing keyed events");
    const owner = await ownerOfDispatch(first);
    const [started] = await decisions(first);
    const [reserved] = await decisions(second);
    if (!started?.taskId || !reserved?.turnId) {
      throw new Error("Missing Task or reservation");
    }
    const reservationId = reserved.turnId;
    await getDb().transaction(async (tx) => {
      await lockEventRuleAdmission(owner, tx);
      expect(await readEventRuleOccupancy(owner, tx)).toEqual({
        holding: 2,
        waiting: 2,
      });
      expect(
        await readEventRuleOccupancy(owner, tx, {
          reservationId,
        }),
      ).toEqual({ holding: 1, waiting: 2 });
    });
    await unwrapAsync(
      fixture.h.apiClient.api
        .tasks({ taskId: started.taskId })
        .cancel.post(undefined, { headers: fixture.h.headers }),
    );
    await getDb().transaction(async (tx) => {
      await lockEventRuleAdmission(owner, tx);
      const occupancy = await readEventRuleOccupancy(owner, tx);
      expect(occupancy.holding + occupancy.waiting).toBe(3);
    });
  });

  test("uses the existing group mutex, permits another rule, and reads current limits without row locks", async () => {
    const fixture = await setup();
    await publish(fixture);
    const id = await receive(fixture.installationId);
    await processGitHubEvent(id, githubEventProcessingDeps(context()));
    const owner = await ownerOfDispatch(id);
    await getDb().transaction(async (tx) => {
      await lockEventRuleAdmission(owner, tx);
      expect(await readEventRuleAdmissionLimit(owner, tx)).toEqual({
        max: 1,
        waiting: 1,
      });
      expect(
        await readEventRuleAdmissionLimit(
          { ...owner, projectId: createUuidV7() },
          tx,
        ),
      ).toBeNull();
      await getDb().transaction(async (other) => {
        expect(await tryLockEventRuleAdmission(owner, other)).toBe(false);
        expect(
          await tryLockConcurrencyGroup(
            {
              groupId: createUuidV7(),
              projectId: owner.projectId,
              kind: "event_rule",
              name: owner.eventRuleId,
              scope: "",
              per: "project",
              max: 1,
              waiting: 1,
            },
            other,
          ),
        ).toBe(false);
        expect(
          await tryLockEventRuleAdmission(
            { ...owner, eventRuleId: createUuidV7() },
            other,
          ),
        ).toBe(true);
        await other
          .update(automationEventRules)
          .set({ concurrencyMax: 3, concurrencyWaiting: 4, removedAt: new Date() })
          .where(eq(automationEventRules.id, owner.eventRuleId));
      });
      expect(await readEventRuleAdmissionLimit(owner, tx)).toEqual({
        max: 3,
        waiting: 4,
      });
    });
  });
});
