import { describe, expect } from "bun:test";
import { createConcurrencyGroupHarness } from "tests/tasks/task/integration/concurrency-group-test-support";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { groupRowOf } from "./concurrency-group-test-support";

describe("step concurrency groups", () => {
  const harness = createConcurrencyGroupHarness("step-concurrency-group-rows");

  const archive = async (stepDefinitionId: string) =>
    await unwrapAsync(
      harness.apiClient.api["step-definitions"]({
        stepDefinitionId,
      }).archive.put(undefined, { headers: harness.requireSetup().headers }),
    );

  concurrentTest("publishing a step creates its group", async () => {
    const step = await harness.createStep({ max: 2, waiting: 3 });

    const row = await groupRowOf(
      harness.requireSetup().projectId,
      "step",
      step.key,
    );

    expect(row).toMatchObject({
      per: "workItem",
      max: 2,
      waiting: 3,
      deletedAt: null,
    });
  });

  concurrentTest("a step with no limit has a group with no limit", async () => {
    const step = await harness.createStep(null);

    const row = await groupRowOf(
      harness.requireSetup().projectId,
      "step",
      step.key,
    );

    expect(row).toMatchObject({ per: "workItem", max: null, waiting: null });
  });

  concurrentTest(
    "a new version updates the limit on the same row",
    async () => {
      const { projectId } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      const before = await groupRowOf(projectId, "step", first.key);

      await harness.createStep(
        { max: 4, waiting: 2 },
        { key: first.key, version: 2 },
      );

      const after = await groupRowOf(projectId, "step", first.key);
      expect(after.id).toBe(before.id);
      expect(after).toMatchObject({ max: 4, waiting: 2 });
    },
  );

  concurrentTest(
    "archiving the latest active version restores the previous one's limit",
    async () => {
      const { projectId } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      const second = await harness.createStep(
        { max: 5, waiting: 5 },
        { key: first.key, version: 2 },
      );

      await archive(second.id);

      expect(await groupRowOf(projectId, "step", first.key)).toMatchObject({
        max: 1,
        waiting: 0,
      });
    },
  );

  concurrentTest(
    "archiving an older version leaves the latest one's limit",
    async () => {
      const { projectId } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      await harness.createStep(
        { max: 3, waiting: 1 },
        { key: first.key, version: 2 },
      );

      await archive(first.id);

      expect(await groupRowOf(projectId, "step", first.key)).toMatchObject({
        max: 3,
        waiting: 1,
      });
    },
  );

  concurrentTest(
    "archiving the last active version keeps the last limit",
    async () => {
      const { projectId } = harness.requireSetup();
      const step = await harness.createStep({ max: 2, waiting: 1 });

      await archive(step.id);

      expect(await groupRowOf(projectId, "step", step.key)).toMatchObject({
        max: 2,
        waiting: 1,
        deletedAt: null,
      });
    },
  );

  concurrentTest(
    "a project-wide limit makes a project-wide group",
    async () => {
      const step = await harness.createStep({
        max: 2,
        waiting: 3,
        per: "project",
      });

      expect(
        await groupRowOf(harness.requireSetup().projectId, "step", step.key),
      ).toMatchObject({ per: "project", max: 2, waiting: 3 });
    },
  );

  concurrentTest(
    "changing per with no live Task in the group is accepted",
    async () => {
      const { projectId } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      const { task } = await harness.startTask(await harness.seedItem(), first);
      await harness.cancel(task.id);

      await harness.createStep(
        { max: 1, waiting: 0, per: "project" },
        { key: first.key, version: 2 },
      );

      expect(await groupRowOf(projectId, "step", first.key)).toMatchObject({
        per: "project",
      });
    },
  );

  concurrentTest(
    "changing per with a live Task in the group is rejected",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      await harness.startTask(await harness.seedItem(), first);

      const { error } = await harness.apiClient.api["step-definitions"].post(
        {
          projectId,
          key: first.key,
          name: "Limited step",
          description: "Step for concurrency group tests",
          prompt: "Do the work.",
          version: 2,
          kind: "user_defined",
          inputSchemaJson: { type: "object" },
          resultSchemaJson: { type: "object" },
          concurrency: { max: 1, waiting: 0, per: "project" },
          grants: [],
          status: "active",
          repo: { mode: "readOnly" },
        },
        { headers },
      );

      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_SCOPE_CHANGED",
        meta: {
          kind: "step",
          name: first.key,
          from: "workItem",
          to: "project",
          liveTasks: 1,
        },
      });
      expect(await groupRowOf(projectId, "step", first.key)).toMatchObject({
        per: "workItem",
      });
    },
  );

  concurrentTest(
    "archiving a version that would change per under a live Task is rejected",
    async () => {
      const { projectId } = harness.requireSetup();
      const first = await harness.createStep({ max: 1, waiting: 0 });
      const second = await harness.createStep(
        { max: 1, waiting: 0, per: "project" },
        { key: first.key, version: 2 },
      );
      await harness.startTask(await harness.seedItem(), second);

      const { error } = await harness.apiClient.api["step-definitions"]({
        stepDefinitionId: second.id,
      }).archive.put(undefined, { headers: harness.requireSetup().headers });

      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_SCOPE_CHANGED",
      });
      expect(await groupRowOf(projectId, "step", first.key)).toMatchObject({
        per: "project",
      });
    },
  );
});
