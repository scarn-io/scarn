import { describe, expect } from "bun:test";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import { getDb } from "@/lib/db";
import type { Result } from "@/lib/result";
import {
  startTaskFromStepDefinition,
  type StartedTask,
} from "@/tasks/task/application/start-task-from-step-definition";
import type { ConcurrencyGroupFullError } from "@/tasks/task/application/task-group";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createConcurrencyGroupHarness,
  membershipsOf,
  type Step,
} from "./concurrency-group-test-support";

const NOW = new Date("2026-11-02T12:00:00.000Z");

const uniqueKey = (prefix: string) =>
  `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

/**
 * A step version names up to two named groups (`concurrencyGroups`), and
 * every Task of that version joins them besides the step's own group. Steps
 * that name the same group share it.
 */
describe("Steps join named concurrency groups", () => {
  const {
    appContext,
    apiClient,
    requireSetup,
    postStep,
    createStep,
    seedItem,
    postTask,
    startTask,
    stateOf,
    cancel,
  } = createConcurrencyGroupHarness("concurrency-named-steps");

  const defineGroup = async (
    key: string,
    body: { per?: "workItem" | "project"; max: number; waiting: number },
  ) => {
    const { projectId, headers } = requireSetup();
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .put(body, { headers }),
    );
  };

  const startOnConversation = async (
    step: Step,
  ): Promise<Result<StartedTask, ConcurrencyGroupFullError>> => {
    const { projectId } = requireSetup();
    const stepDefinition = await appContext.stepDefinitionRepo.load(step.id);
    if (!stepDefinition) {
      throw new Error("Expected the step definition");
    }
    const conversation = await appContext.conversationRepo.create(
      ConversationEntity.open({ projectId, now: NOW }),
    );
    return await getDb().transaction(
      async (tx) =>
        await startTaskFromStepDefinition(
          stepDefinition,
          {
            workItemId: null,
            conversationId: conversation.id,
            projectId,
            inputJson: null,
            executionTimeoutSeconds: null,
            startedByUserId: null,
          },
          appContext,
          tx,
        ),
    );
  };

  concurrentTest(
    "two steps naming one per-work-item group take turns on a work item, not across work items",
    async () => {
      const branch = uniqueKey("branch");
      await defineGroup(branch, { per: "workItem", max: 1, waiting: 1 });
      const proposeFix = await createStep(null, {
        key: uniqueKey("propose-fix"),
        concurrencyGroups: [branch],
      });
      const writeTest = await createStep(null, {
        key: uniqueKey("write-test"),
        concurrencyGroups: [branch],
      });
      const item = await seedItem();
      const other = await seedItem();

      const fix = await startTask(item, proposeFix);
      const test = await startTask(item, writeTest);
      const elsewhere = await startTask(other, writeTest);

      expect(fix.task.status).toBe("queued");
      expect(test.task.status).toBe("waiting_for_concurrency_slot");
      expect(elsewhere.task.status).toBe("queued");
      expect(await membershipsOf(test.task.id)).toEqual([
        { kind: "step", name: writeTest.key, per: "workItem", scope: item },
        { kind: "named", name: branch, per: "workItem", scope: item },
      ]);

      await cancel(fix.task.id);

      expect((await stateOf(test.task.id)).status).toBe("queued");
    },
  );

  concurrentTest(
    "a step with its own limit and a named group waits for both",
    async () => {
      const api = uniqueKey("api");
      await defineGroup(api, { per: "project", max: 1, waiting: 5 });
      const own = await createStep(
        { max: 1, waiting: 5 },
        { concurrencyGroups: [api] },
      );
      const other = await createStep(null, { concurrencyGroups: [api] });
      const item = await seedItem();

      const holder = await startTask(item, own);
      const sameStep = await startTask(item, own);
      const otherStep = await startTask(await seedItem(), other);

      expect(sameStep.task.status).toBe("waiting_for_concurrency_slot");
      expect(otherStep.task.status).toBe("waiting_for_concurrency_slot");

      await cancel(holder.task.id);

      expect((await stateOf(sameStep.task.id)).status).toBe("queued");
      expect((await stateOf(otherStep.task.id)).status).toBe(
        "waiting_for_concurrency_slot",
      );
    },
  );

  concurrentTest(
    "each Task keeps the groups of its own step version",
    async () => {
      const first = uniqueKey("first");
      const second = uniqueKey("second");
      await defineGroup(first, { per: "project", max: 5, waiting: 0 });
      await defineGroup(second, { per: "project", max: 5, waiting: 0 });
      const v1 = await createStep(null, { concurrencyGroups: [first] });
      const v2 = await createStep(null, {
        key: v1.key,
        version: 2,
        concurrencyGroups: [second],
      });
      const item = await seedItem();

      const fromV1 = await startTask(item, v1);
      const fromV2 = await startTask(item, v2);

      expect(
        (await membershipsOf(fromV1.task.id)).filter(
          ({ kind }) => kind === "named",
        ),
      ).toEqual([{ kind: "named", name: first, per: "project", scope: "" }]);
      expect(
        (await membershipsOf(fromV2.task.id)).filter(
          ({ kind }) => kind === "named",
        ),
      ).toEqual([{ kind: "named", name: second, per: "project", scope: "" }]);
    },
  );

  concurrentTest(
    "a Slack-started Task joins its step's project-wide named group; a manual start while it runs is dropped naming it",
    async () => {
      const jira = uniqueKey("jira");
      await defineGroup(jira, { per: "project", max: 1, waiting: 0 });
      const jiraSyncNow = await createStep(null, {
        key: uniqueKey("jira-sync-now"),
        concurrencyGroups: [jira],
      });

      const started = await startOnConversation(jiraSyncNow);
      if (!started.ok) {
        throw started.error;
      }
      const dropped = await postTask(await seedItem(), jiraSyncNow);

      expect(await membershipsOf(started.value.task.id)).toEqual([
        { kind: "named", name: jira, per: "project", scope: "" },
      ]);
      expect(dropped.error?.status).toBe(409);
      expect(dropped.error?.value).toMatchObject({
        code: "Scarn.ConcurrencyGroupFull",
        meta: {
          group: { kind: "named", name: jira, scope: null },
          heldBy: [started.value.task.id],
        },
      });
      expect(
        (dropped.error?.value as { detail?: string } | undefined)?.detail,
      ).toContain(`"${jira}"`);
    },
  );

  concurrentTest("the same group named twice is rejected", async () => {
    const group = uniqueKey("dup");
    await defineGroup(group, { max: 1, waiting: 0 });

    const { error } = await postStep(null, {
      key: uniqueKey("step"),
      concurrencyGroups: [group, group],
    });

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      code: "STEP_DEFINITION_CONCURRENCY_GROUPS_NOT_UNIQUE",
    });
  });

  concurrentTest("an unknown or deleted group is rejected", async () => {
    const { projectId, headers } = requireSetup();
    const deleted = uniqueKey("deleted");
    await defineGroup(deleted, { max: 1, waiting: 0 });
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key: deleted })
        .delete(undefined, { headers }),
    );
    const unknown = uniqueKey("unknown");

    const { error } = await postStep(null, {
      key: uniqueKey("step"),
      concurrencyGroups: [unknown, deleted],
    });

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      code: "CONCURRENCY_GROUP_NOT_FOUND",
      meta: { names: [unknown, deleted] },
    });
  });

  concurrentTest("three groups are rejected", async () => {
    const keys = [uniqueKey("a"), uniqueKey("b"), uniqueKey("c")];
    for (const key of keys) {
      await defineGroup(key, { max: 1, waiting: 0 });
    }

    const { error } = await postStep(null, {
      key: uniqueKey("step"),
      concurrencyGroups: keys,
    });

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      code: "CONCURRENCY_GROUP_LIMIT_EXCEEDED",
    });
  });

  concurrentTest(
    "a group an active step names can't be deleted; once no active version names it, it can",
    async () => {
      const { projectId, headers } = requireSetup();
      const group = uniqueKey("held");
      await defineGroup(group, { max: 1, waiting: 0 });
      const step = await createStep(null, { concurrencyGroups: [group] });
      const remove = async () =>
        await apiClient.api
          .projects({ projectId })
          ["concurrency-groups"]({ key: group })
          .delete(undefined, { headers });

      const refused = await remove();
      await unwrapAsync(
        apiClient.api["step-definitions"]({
          stepDefinitionId: step.id,
        }).archive.put(undefined, { headers }),
      );
      const accepted = await remove();

      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { stepKeys: [step.key] },
      });
      expect(accepted.error).toBeNull();
    },
  );

  concurrentTest(
    "the step definition reads back its named groups",
    async () => {
      const group = uniqueKey("read");
      await defineGroup(group, { max: 1, waiting: 0 });
      const step = await createStep(null, { concurrencyGroups: [group] });

      const read = await unwrapAsync(
        apiClient.api["step-definitions"]({ stepDefinitionId: step.id }).get({
          headers: requireSetup().headers,
        }),
      );

      expect(read.concurrencyGroups).toEqual([group]);
    },
  );
});
