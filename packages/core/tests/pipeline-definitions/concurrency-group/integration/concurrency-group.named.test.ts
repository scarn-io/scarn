import { describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { taskConcurrencyGroups } from "@/lib/db/schema";
import { DrizzleConcurrencyGroupRepo } from "@/pipeline-definitions/concurrency-group/infra/drizzle-concurrency-group-repo";
import { createConcurrencyGroupHarness } from "tests/tasks/task/integration/concurrency-group-test-support";
import { createScarnTreaty } from "tests/treaty";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { groupRowOf } from "./concurrency-group-test-support";

const uniqueKey = () => `group-${crypto.randomUUID().slice(0, 8)}`;

/** Every named group is referred to by the step `propose-fix`. */
class ReferencedConcurrencyGroupRepo extends DrizzleConcurrencyGroupRepo {
  override async listReferences() {
    return await Promise.resolve({
      stepKeys: ["propose-fix"],
      scheduleIds: [],
      eventRuleIds: [],
      chatConfigs: [],
    });
  }
}

describe("named concurrency groups", () => {
  const harness = createConcurrencyGroupHarness("named-concurrency-groups");
  const referencedApi = createScarnTreaty(
    createApp(
      createAppContext({
        concurrencyGroupRepo: new ReferencedConcurrencyGroupRepo(),
      }),
    ),
  );

  const groups = () =>
    harness.apiClient.api.projects({
      projectId: harness.requireSetup().projectId,
    })["concurrency-groups"];

  const put = async (
    key: string,
    body: {
      per?: "workItem" | "project";
      max: number;
      waiting: number;
      description?: string;
    },
  ) =>
    await groups()({ key }).put(body, {
      headers: harness.requireSetup().headers,
    });

  const remove = async (key: string) =>
    await groups()({ key }).delete(undefined, {
      headers: harness.requireSetup().headers,
    });

  const list = async (query: {
    kind?: "named" | "step" | "schedule" | "all";
  }) =>
    await unwrapAsync(
      groups().get({ headers: harness.requireSetup().headers, query }),
    );

  /** Starts a live Task and makes it a member of the named group `key`. */
  const holdWithLiveTask = async (key: string) => {
    const { projectId } = harness.requireSetup();
    const step = await harness.createStep(null);
    const workItemId = await harness.seedItem();
    const { task } = await harness.startTask(workItemId, step);
    const group = await groupRowOf(projectId, "named", key);
    await getDb().insert(taskConcurrencyGroups).values({
      taskId: task.id,
      projectId,
      concurrencyGroupId: group.id,
      scope: workItemId,
    });
  };

  concurrentTest("a group is created, then updated on its row", async () => {
    const key = uniqueKey();

    const created = await unwrapAsync(
      put(key, { max: 1, waiting: 5, description: "One branch writer" }),
    );
    const updated = await unwrapAsync(put(key, { max: 2, waiting: 0 }));

    expect(created).toMatchObject({
      kind: "named",
      name: key,
      per: "workItem",
      max: 1,
      waiting: 5,
      description: "One branch writer",
      liveTasks: 0,
      waitingTasks: 0,
    });
    expect(updated).toMatchObject({
      id: created.id,
      max: 2,
      waiting: 0,
      description: null,
    });
  });

  concurrentTest("listing shows named groups unless asked", async () => {
    const key = uniqueKey();
    const step = await harness.createStep({ max: 1, waiting: 0 });
    await unwrapAsync(put(key, { per: "project", max: 3, waiting: 1 }));

    const named = await list({});
    const all = await list({ kind: "all" });
    const steps = await list({ kind: "step" });

    expect(named.find((group) => group.name === key)).toMatchObject({
      kind: "named",
      per: "project",
      max: 3,
      waiting: 1,
    });
    expect(named.every((group) => group.kind === "named")).toBe(true);
    expect(all.map((group) => group.name)).toContain(key);
    expect(all.map((group) => group.name)).toContain(step.key);
    expect(steps.map((group) => group.name)).toContain(step.key);
    expect(steps.map((group) => group.name)).not.toContain(key);
  });

  concurrentTest("listing counts the Tasks that hold a group", async () => {
    const key = uniqueKey();
    await unwrapAsync(put(key, { max: 1, waiting: 0 }));
    await holdWithLiveTask(key);

    const listed = await list({});

    expect(listed.find((group) => group.name === key)).toMatchObject({
      liveTasks: 1,
      waitingTasks: 0,
    });
  });

  concurrentTest("listing shows what uses each group", async () => {
    const key = uniqueKey();
    await unwrapAsync(put(key, { max: 1, waiting: 0 }));
    const joiner = await harness.createStep(null, {
      key: uniqueKey(),
      concurrencyGroups: [key],
    });
    const own = await harness.createStep({ max: 1, waiting: 0 });

    const all = await list({ kind: "all" });

    expect(all.find((group) => group.name === key)?.usedBy).toEqual({
      stepKeys: [joiner.key],
      scheduleIds: [],
      eventRuleIds: [],
      chatConfigs: [],
    });
    expect(
      all.find((group) => group.kind === "step" && group.name === own.key)
        ?.usedBy,
    ).toEqual({ stepKeys: [own.key], scheduleIds: [], eventRuleIds: [], chatConfigs: [] });
  });

  concurrentTest("an invalid key or limit is rejected", async () => {
    const badKey = await put("Not_Valid", { max: 1, waiting: 0 });
    const badMax = await put(uniqueKey(), { max: 0, waiting: 0 });
    const badWaiting = await put(uniqueKey(), { max: 1, waiting: -1 });

    expect(badKey.error?.status).toBe(422);
    expect(badMax.error?.status).toBe(422);
    expect(badWaiting.error?.status).toBe(422);
  });

  concurrentTest(
    "changing per with no live Task in the group is accepted",
    async () => {
      const key = uniqueKey();
      await unwrapAsync(put(key, { max: 1, waiting: 0 }));

      const changed = await unwrapAsync(
        put(key, { per: "project", max: 1, waiting: 0 }),
      );

      expect(changed.per).toBe("project");
    },
  );

  concurrentTest(
    "changing per with a live Task in the group is rejected",
    async () => {
      const { projectId } = harness.requireSetup();
      const key = uniqueKey();
      await unwrapAsync(put(key, { max: 1, waiting: 0 }));
      await holdWithLiveTask(key);

      const { error } = await put(key, { per: "project", max: 1, waiting: 0 });

      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_SCOPE_CHANGED",
        meta: {
          kind: "named",
          name: key,
          from: "workItem",
          to: "project",
          liveTasks: 1,
        },
      });
      expect(await groupRowOf(projectId, "named", key)).toMatchObject({
        per: "workItem",
      });
    },
  );

  concurrentTest(
    "a deleted group keeps its row and is restored on the same one",
    async () => {
      const { projectId } = harness.requireSetup();
      const key = uniqueKey();
      const created = await unwrapAsync(put(key, { max: 1, waiting: 2 }));

      const deleted = await unwrapAsync(remove(key));
      const afterDelete = await groupRowOf(projectId, "named", key);
      const listed = await list({});
      const restored = await unwrapAsync(put(key, { max: 4, waiting: 0 }));

      expect(deleted).toEqual({ deleted: true });
      expect(afterDelete.deletedAt).not.toBeNull();
      expect(afterDelete).toMatchObject({ max: 1, waiting: 2 });
      expect(listed.map((group) => group.name)).not.toContain(key);
      expect(restored).toMatchObject({ id: created.id, max: 4, waiting: 0 });
      expect((await groupRowOf(projectId, "named", key)).deletedAt).toBeNull();
    },
  );

  concurrentTest(
    "a group with live Tasks can be deleted; they keep their place",
    async () => {
      const key = uniqueKey();
      await unwrapAsync(put(key, { max: 1, waiting: 0 }));
      await holdWithLiveTask(key);

      const deleted = await unwrapAsync(remove(key));

      expect(deleted).toEqual({ deleted: true });
    },
  );

  concurrentTest(
    "deleting an unknown or deleted group is not found",
    async () => {
      const key = uniqueKey();
      await unwrapAsync(put(key, { max: 1, waiting: 0 }));
      await unwrapAsync(remove(key));

      const unknown = await remove(uniqueKey());
      const again = await remove(key);

      expect(unknown.error?.status).toBe(404);
      expect(again.error?.status).toBe(404);
    },
  );

  concurrentTest(
    "a group a step or schedule refers to cannot be deleted",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const key = uniqueKey();
      await unwrapAsync(put(key, { max: 1, waiting: 0 }));

      const { error } = await referencedApi.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .delete(undefined, { headers });

      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { name: key, stepKeys: ["propose-fix"], scheduleIds: [] },
      });
      expect((await groupRowOf(projectId, "named", key)).deletedAt).toBeNull();
    },
  );

  concurrentTest(
    "a step group of the same name is not a named group",
    async () => {
      const { projectId } = harness.requireSetup();
      const key = uniqueKey();
      await harness.createStep({ max: 1, waiting: 0 }, { key });

      const { error } = await remove(key);

      expect(error?.status).toBe(404);
      expect((await groupRowOf(projectId, "step", key)).deletedAt).toBeNull();
    },
  );
});
