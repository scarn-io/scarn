import { describe, expect } from "bun:test";
import type { Logger } from "@scarn/observability/logging";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { readDroppedTaskExecutionConfigConnectorIds } from "@/tasks/task-execution-config/contracts/task-execution-config-dropped-connectors";
import {
  convertTaskExecutionConfigV4ToV5,
  CURRENT_TASK_EXECUTION_CONFIG_SCHEMA_VERSION,
  readStoredTaskExecutionConfig,
  taskExecutionConfigConverters,
} from "@/tasks/task-execution-config/contracts/task-execution-config-stored";
import { taskExecutionConfigFromRow } from "@/tasks/task-execution-config/infra/drizzle-task-execution-config-repo";
import { concurrentTest } from "tests/utils";
import v3Fixture from "../fixtures/v3.json";
import v4ConnectorsFixture from "../fixtures/v4-connectors.json";
import v4Fixture from "../fixtures/v4.json";
import v5CommitFixture from "../fixtures/v5-commit.json";
import v5ImageFixture from "../fixtures/v5-image.json";
import v5Fixture from "../fixtures/v5.json";
import v5MachineKeysFixture from "../fixtures/v5-machine-keys.json";

const v4EnvironmentWithoutConnectors: Partial<
  typeof v4ConnectorsFixture.environmentJson
> = {
  ...v4ConnectorsFixture.environmentJson,
};
delete v4EnvironmentWithoutConnectors.connectors;

const recordingLogger = () => {
  const warnings: unknown[][] = [];
  const logger = {
    warn: (...args: unknown[]) => warnings.push(args),
  } as unknown as Logger;
  return { logger, warnings };
};

describe("task execution config stored v5 (no inline connectors)", () => {
  concurrentTest("activates v5 in the current reader and converters", () => {
    expect(CURRENT_TASK_EXECUTION_CONFIG_SCHEMA_VERSION).toBe(5);
    expect(Object.keys(taskExecutionConfigConverters)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  concurrentTest("reads the v5 fixture as stored", () => {
    expect<object>(readStoredTaskExecutionConfig(5, v5Fixture)).toEqual({
      success: true,
      content: {
        environment: v5Fixture.environmentJson,
        git: v5Fixture.gitJson,
        mcp: v5Fixture.mcpJson,
        healthChecks: v5Fixture.healthChecksJson,
      },
    });
  });

  concurrentTest("reads the v5 image runtime fixture as stored", () => {
    expect<object>(readStoredTaskExecutionConfig(5, v5ImageFixture)).toEqual({
      success: true,
      content: {
        environment: v5ImageFixture.environmentJson,
        git: v5ImageFixture.gitJson,
        mcp: v5ImageFixture.mcpJson,
        healthChecks: v5ImageFixture.healthChecksJson,
      },
    });
  });

  concurrentTest("reads the v5 commit repo fixture as stored", () => {
    expect<object>(readStoredTaskExecutionConfig(5, v5CommitFixture)).toEqual({
      success: true,
      content: {
        environment: null,
        git: v5CommitFixture.gitJson,
        mcp: null,
        healthChecks: null,
      },
    });
  });

  concurrentTest("v4 has no commit repo", () => {
    expect(readStoredTaskExecutionConfig(4, v5CommitFixture).success).toBe(
      false,
    );
  });

  concurrentTest("reads a v5 server's machine keys as stored", () => {
    expect<object>(
      readStoredTaskExecutionConfig(5, v5MachineKeysFixture),
    ).toEqual({
      success: true,
      content: {
        environment: null,
        git: null,
        mcp: v5MachineKeysFixture.mcpJson,
        healthChecks: null,
      },
    });
  });

  concurrentTest("reads a v5 server without machine keys", () => {
    const billing: Partial<typeof v5MachineKeysFixture.mcpJson.billing> = {
      ...v5MachineKeysFixture.mcpJson.billing,
    };
    delete billing.machineKeys;
    const read = readStoredTaskExecutionConfig(5, {
      ...v5MachineKeysFixture,
      mcpJson: { billing },
    });
    expect<object>(read).toMatchObject({
      success: true,
      content: { mcp: { billing } },
    });
  });

  concurrentTest("drops a v4 inline environment's connectors", () => {
    const read = readStoredTaskExecutionConfig(4, v4ConnectorsFixture);
    expect<object>(read).toMatchObject({
      success: true,
      content: { environment: v4EnvironmentWithoutConnectors },
    });
    expect(
      readDroppedTaskExecutionConfigConnectorIds(4, v4ConnectorsFixture),
    ).toEqual(["datadog", "retired-connector"]);
  });

  concurrentTest("reports no dropped connectors when there are none", () => {
    expect(readDroppedTaskExecutionConfigConnectorIds(4, v4Fixture)).toEqual(
      [],
    );
    expect(readDroppedTaskExecutionConfigConnectorIds(3, v3Fixture)).toEqual(
      [],
    );
    expect(readDroppedTaskExecutionConfigConnectorIds(5, v5Fixture)).toEqual(
      [],
    );
  });

  concurrentTest("drops a v3 inline environment's connectors", () => {
    const read = readStoredTaskExecutionConfig(3, {
      ...v3Fixture,
      environmentJson: { kind: "inline", connectors: ["datadog"] },
    });
    expect<object>(read).toMatchObject({
      success: true,
      content: { environment: { kind: "inline" } },
    });
  });

  concurrentTest("the converter leaves named and absent environments", () => {
    const rest = { git: null, mcp: null, healthChecks: null };
    expect(
      convertTaskExecutionConfigV4ToV5({
        ...rest,
        environment: { kind: "named", name: "frontend" },
      }).environment,
    ).toEqual({ kind: "named", name: "frontend" });
    expect(
      convertTaskExecutionConfigV4ToV5({ ...rest, environment: null })
        .environment,
    ).toBeNull();
  });

  concurrentTest(
    "the row mapper warns, naming the import and the unknown id",
    () => {
      const { logger, warnings } = recordingLogger();
      const loaded = taskExecutionConfigFromRow(
        {
          ...v4ConnectorsFixture,
          id: createUuidV7(),
          projectId: createUuidV7(),
          contentHash: "hash",
          createdAt: new Date(),
        },
        logger,
      );
      expect<object | null>(loaded.environment).toEqual(
        v4EnvironmentWithoutConnectors,
      );
      expect(warnings).toHaveLength(1);
      const message = String(warnings[0]?.[1]);
      expect(message).toContain(
        'import { datadog } from "@scarn/sdk/connectors"',
      );
      expect(message).toContain("retired-connector is not in the connector");
    },
  );
});
