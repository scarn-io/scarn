import { describe, expect } from "bun:test";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { chatConfigLayerInputSchema } from "@/conversations/chat-config/contracts/chat-config";
import {
  CURRENT_TASK_SCHEMA_VERSION,
  readStoredTaskRunFacts,
} from "@/tasks/task/contracts/task-stored";
import { findMigrationStatement } from "tests/lib/db/core-migrations";
import { concurrentTest } from "tests/utils";
import taskV1Fixture from "../fixtures/task-v1.json";
import taskV1BuiltInFixture from "../fixtures/task-v1-built-in.json";
import taskV1DesignerFixture from "../fixtures/task-v1-designer.json";

/** A config stored before `features.designer` existed reads it as off. */
const withDesignerDefault = (stored: {
  features: { workItems: unknown[]; designer?: boolean };
}) => ({
  ...stored,
  features: { designer: false, ...stored.features },
});

const backfill = findMigrationStatement('SET "chat_config_json" = \'');
const backfillSql = backfill.statements[backfill.index] ?? "";

describe("task chat config stored read", () => {
  concurrentTest.each([
    ["task-v1", taskV1Fixture],
    ["task-v1-built-in", taskV1BuiltInFixture],
    ["task-v1-designer", taskV1DesignerFixture],
  ])("reads the %s fixture as stored", (_name, fixture) => {
    expect(fixture.schemaVersion).toBeLessThanOrEqual(
      CURRENT_TASK_SCHEMA_VERSION,
    );
    const read = readStoredTaskRunFacts(fixture.schemaVersion, fixture);
    if (!read.success) throw new Error(read.reason);
    expect<object | null>(read.value.chatConfig).toEqual(
      withDesignerDefault(fixture.chatConfigJson),
    );
  });

  concurrentTest("reads a config without designer as designer off", () => {
    const read = readStoredTaskRunFacts(2, taskV1BuiltInFixture);
    if (!read.success) throw new Error(read.reason);
    expect(read.value.chatConfig?.features.designer).toBe(false);
  });

  concurrentTest("the task-v1 fixture is valid input today", () => {
    expect(
      chatConfigLayerInputSchema.safeParse(taskV1Fixture.chatConfigJson)
        .success,
    ).toBe(true);
  });

  concurrentTest("the built-in fixture is the built-in config", () => {
    expect<object>(
      withDesignerDefault(taskV1BuiltInFixture.chatConfigJson),
    ).toEqual(BUILT_IN_CHAT_CONFIG);
  });

  concurrentTest("the backfill writes the built-in config", () => {
    const literal = /SET "chat_config_json" = '([^']+)'::jsonb/.exec(
      backfillSql,
    )?.[1];
    expect(literal).toBeDefined();
    expect(
      withDesignerDefault(
        JSON.parse(literal ?? "null") as Parameters<
          typeof withDesignerDefault
        >[0],
      ),
    ).toEqual(BUILT_IN_CHAT_CONFIG);
  });

  concurrentTest("reads a null or absent column as not a chat", () => {
    for (const columns of [
      { grants: [], environmentSelectionJson: null, chatConfigJson: null },
      { grants: [], environmentSelectionJson: null, chatConfigJson: undefined },
    ]) {
      const read = readStoredTaskRunFacts(1, columns);
      if (!read.success) throw new Error(read.reason);
      expect(read.value.chatConfig).toBeNull();
    }
  });

  concurrentTest(
    "reads unknown credentials as read-only and doesn't reapply write rules",
    () => {
      const read = readStoredTaskRunFacts(2, {
        grants: [],
        environmentSelectionJson: null,
        chatConfigJson: {
          ...BUILT_IN_CHAT_CONFIG,
          git: { baseBranch: "{{input.branch}}", gitCredentials: "always" },
          concurrency: { limit: { max: 0, waiting: 0 }, group: null },
          retired: true,
        },
      });
      if (!read.success) throw new Error(read.reason);
      expect(read.value.chatConfig).toEqual({
        ...BUILT_IN_CHAT_CONFIG,
        git: { baseBranch: "{{input.branch}}", gitCredentials: "none" },
        concurrency: { limit: { max: 0, waiting: 0 }, group: null },
      });
    },
  );

  concurrentTest("rejects a config missing a field", () => {
    const partial = Object.fromEntries(
      Object.entries(BUILT_IN_CHAT_CONFIG).filter(
        ([key]) => key !== "timeoutSeconds",
      ),
    );
    const read = readStoredTaskRunFacts(2, {
      grants: [],
      environmentSelectionJson: null,
      chatConfigJson: partial,
    });
    expect(read.success).toBe(false);
  });
});
