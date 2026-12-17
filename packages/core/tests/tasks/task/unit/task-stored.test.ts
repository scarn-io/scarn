import { describe, expect } from "bun:test";
import { findArtifactFieldsWithProblems } from "@scarn/sdk/contracts/artifacts";
import { findBundleField } from "@/tasks/task-artifact/domain/bundle-field";
import {
  CURRENT_TASK_SCHEMA_VERSION,
  readStoredTask,
  readStoredTaskInstructions,
  readStoredTaskRunFacts,
} from "@/tasks/task/contracts/task-stored";
import { concurrentTest } from "tests/utils";
import {
  currentRetryJson,
  storedTaskFixtures,
  type StoredTaskFixture,
} from "../integration/stored-task-fixtures";

const columnsOf = (fixture: StoredTaskFixture) => ({
  ...fixture,
  grants: fixture.grantsJson,
  heldWorkItemChangesJson: fixture.heldWorkItemChangesJson ?? [],
});

describe("tasks stored reader", () => {
  for (const [name, fixture] of Object.entries(storedTaskFixtures)) {
    concurrentTest(`reads the ${name} fixture`, () => {
      expect(fixture.schemaVersion).toBeLessThanOrEqual(
        CURRENT_TASK_SCHEMA_VERSION,
      );
      const read = readStoredTask(fixture.schemaVersion, columnsOf(fixture));
      expect(read as unknown).toEqual({
        success: true,
        value: {
          entrypointJson: fixture.entrypointJson,
          toolCallJson: fixture.toolCallJson,
          resultSchemaJson: fixture.resultSchemaJson,
          inputJson: fixture.inputJson,
          retryJson: currentRetryJson(fixture),
          grants: fixture.grantsJson,
          heldWorkItemChanges:
            (fixture as StoredTaskFixture).heldWorkItemChangesJson ?? [],
          resultJson: fixture.resultJson,
          errorJson: fixture.errorJson,
          chatConfig: null,
        },
      });
      expect(
        readStoredTaskInstructions(fixture.schemaVersion, fixture) as unknown,
      ).toEqual({
        success: true,
        value: {
          entrypointJson: fixture.entrypointJson,
          toolCallJson: fixture.toolCallJson,
          resultSchemaJson: fixture.resultSchemaJson,
          inputJson: fixture.inputJson,
        },
      });
    });
  }

  concurrentTest(
    "keeps a pipeline node's retry delays and an error's extra keys",
    () => {
      const read = readStoredTask(2, columnsOf(storedTaskFixtures["v2-agent"]));
      expect(read.success && read.value.retryJson).toEqual([
        {
          on: ["Scarn.StepFailed"],
          maxAttempts: 3,
          intervalSeconds: 5,
          backoffRate: 2,
        },
      ]);
      const failed = readStoredTask(1, columnsOf(storedTaskFixtures.failed));
      expect(failed.success && failed.value.errorJson).toMatchObject({
        code: "SCARN_WORKER_EXECUTION_FAILED",
        cause: { exitCode: 1 },
      });
    },
  );

  concurrentTest(
    "v1 → v2 adds 1 to every retry maxAttempts; a null retry stays null",
    () => {
      const v1 = readStoredTask(1, columnsOf(storedTaskFixtures.agent));
      const v2 = readStoredTask(2, columnsOf(storedTaskFixtures["v2-agent"]));
      expect(v1.success && v1.value.retryJson).toEqual(
        v2.success && v2.value.retryJson,
      );
      const zero = readStoredTask(1, {
        ...columnsOf(storedTaskFixtures.code),
        retryJson: [{ on: ["Scarn.All"], maxAttempts: 0 }],
      });
      expect(zero.success && zero.value.retryJson).toEqual([
        { on: ["Scarn.All"], maxAttempts: 1 },
      ]);
      const none = readStoredTask(1, {
        ...columnsOf(storedTaskFixtures.code),
        retryJson: null,
      });
      expect(none.success && none.value.retryJson).toBeNull();
    },
  );

  concurrentTest("reads grants today's write rules would refuse", () => {
    const grantsJson = [
      { resource: "workItem", action: "read", scope: "self" },
      { resource: "workItem", action: "read", scope: "self" },
      { resource: "workItem", action: "retired_action", scope: "self" },
    ];
    const read = readStoredTask(1, {
      ...columnsOf(storedTaskFixtures.code),
      grants: grantsJson,
    });
    expect(read.success && (read.value.grants as unknown)).toEqual(grantsJson);
  });

  concurrentTest("keeps a project grant's keyPrefix", () => {
    const grantsJson = [
      { resource: "workItem", action: "read", scope: "project" },
      {
        resource: "workItem",
        action: "create",
        scope: "project",
        labels: ["acme"],
        keyPrefix: "acme:",
      },
      {
        resource: "workItem",
        action: "update",
        scope: "project",
        keyPrefix: "acme:",
      },
    ];
    const read = readStoredTask(1, {
      ...columnsOf(storedTaskFixtures.scheduled),
      grants: grantsJson,
    });
    expect(read.success && (read.value.grants as unknown)).toEqual(grantsJson);
  });

  concurrentTest(
    "reads held work item changes today's write rules would refuse",
    () => {
      const heldWorkItemChangesJson = [
        {
          kind: "close",
          workItemId: "not-a-uuid",
          reason: "retired_reason",
        },
        { kind: "comment", workItemId: "not-a-uuid", body: "" },
      ];
      const read = readStoredTask(1, {
        ...columnsOf(storedTaskFixtures["held-changes"]),
        heldWorkItemChangesJson,
      });
      expect(
        read.success && (read.value.heldWorkItemChanges as unknown),
      ).toEqual(heldWorkItemChangesJson);
    },
  );

  concurrentTest("a held change of an unknown kind is unreadable", () => {
    const read = readStoredTask(1, {
      ...columnsOf(storedTaskFixtures["held-changes"]),
      heldWorkItemChangesJson: [{ kind: "rename", workItemId: "x" }],
    });
    expect(read.success).toBe(false);
  });

  concurrentTest("an error without a message is unreadable", () => {
    const read = readStoredTask(1, {
      ...columnsOf(storedTaskFixtures.failed),
      errorJson: { name: "Scarn.StepFailed" },
    });
    expect(read.success).toBe(false);
  });

  concurrentTest(
    "drops stored extra connectors, reporting their ids only as run facts",
    () => {
      const fixture = storedTaskFixtures["v2-agent"];
      const read = readStoredTask(2, columnsOf(fixture));
      expect(read.success && read.value).not.toHaveProperty(
        "environmentSelection",
      );
      expect(
        readStoredTaskRunFacts(2, {
          grants: fixture.grantsJson,
          environmentSelectionJson: fixture.environmentSelectionJson,
          chatConfigJson: null,
        }),
      ).toMatchObject({
        success: true,
        value: { droppedExtraConnectorIds: ["example-connector"] },
      });
      expect(
        readStoredTaskRunFacts(2, {
          grants: [],
          environmentSelectionJson: null,
          chatConfigJson: null,
        }),
      ).toMatchObject({
        success: true,
        value: { droppedExtraConnectorIds: [] },
      });
    },
  );

  concurrentTest(
    "an unreadable environment selection makes the row unreadable",
    () => {
      const read = readStoredTask(1, {
        ...columnsOf(storedTaskFixtures.agent),
        environmentSelectionJson: { schemaVersion: 99, extraConnectors: [] },
      });
      expect(read.success).toBe(false);
    },
  );

  concurrentTest("a broken tool call is unreadable", () => {
    const columns = {
      ...columnsOf(storedTaskFixtures["mcp-tool"]),
      toolCallJson: { server: "inventory" },
    };
    expect(readStoredTask(1, columns).success).toBe(false);
    expect(readStoredTaskInstructions(1, columns).success).toBe(false);
  });

  concurrentTest("an unknown schema version is unreadable", () => {
    const fixture = storedTaskFixtures.agent as StoredTaskFixture;
    expect(readStoredTask(99, columnsOf(fixture))).toEqual({
      success: false,
      reason: "unknown schema_version 99 (current is 2)",
    });
    expect(readStoredTaskInstructions(99, fixture).success).toBe(false);
  });

  concurrentTest(
    "the SDK reads bundle and share from a stored bundle field",
    () => {
      const read = readStoredTask(
        1,
        columnsOf(storedTaskFixtures["agent-bundle-field"]),
      );
      const schema = read.success ? read.value.resultSchemaJson : null;
      expect(findArtifactFieldsWithProblems(schema)).toEqual({
        fields: [
          {
            path: "report",
            accept: [],
            nullable: false,
            description: null,
            inArray: false,
            bundle: { entry: "index.html" },
            share: true,
          },
          {
            path: "coverage",
            accept: [],
            nullable: true,
            description: null,
            inArray: false,
            bundle: { entry: "docs/start.html" },
            share: false,
          },
          {
            path: "clip",
            accept: [".webm"],
            nullable: false,
            description: null,
            inArray: false,
            bundle: null,
            share: false,
          },
        ],
        problems: [],
      });
      expect(findBundleField(schema, "report")).toEqual({
        path: "report",
        entry: "index.html",
        share: true,
      });
      expect(findBundleField(schema, "clip")).toBeNull();
    },
  );
});
