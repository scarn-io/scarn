import { describe, expect } from "bun:test";
import {
  CURRENT_ENVIRONMENT_CONTENT_SCHEMA_VERSION,
  readStoredEnvironmentContent,
} from "@/pipeline-definitions/environment/contracts/environment-content-stored";
import { environmentVersionFromRow } from "@/pipeline-definitions/environment/infra/drizzle-environment-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { Logger } from "@scarn/observability/logging";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";
import v2ImageFixture from "../fixtures/v2-image.json";
import v2InputsFixture from "../fixtures/v2-inputs.json";
import v2Fixture from "../fixtures/v2.json";

const v1ContentWithoutConnectors: Partial<typeof v1Fixture.contentJson> = {
  ...v1Fixture.contentJson,
};
delete v1ContentWithoutConnectors.connectors;

const recordingLogger = () => {
  const warnings: unknown[][] = [];
  const logger = {
    warn: (...args: unknown[]) => warnings.push(args),
  } as unknown as Logger;
  return { logger, warnings };
};

const versionRow = (fixture: {
  schemaVersion: number;
  contentJson: object;
}) => ({
  id: createUuidV7(),
  environmentId: createUuidV7(),
  version: 3,
  schemaVersion: fixture.schemaVersion,
  contentJson: fixture.contentJson,
  contentHash: "hash",
  createdByUserId: createUuidV7(),
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
});

describe("environment content stored read", () => {
  concurrentTest("reads the v1 fixture without its connectors", () => {
    const read = readStoredEnvironmentContent(
      v1Fixture.schemaVersion,
      v1Fixture,
    );
    if (!read.success) throw new Error(read.reason);
    expect<object>(read.value).toEqual(v1ContentWithoutConnectors);
  });

  concurrentTest(
    "the row mapper drops v1 connectors with a warning naming the import",
    () => {
      const { logger, warnings } = recordingLogger();
      const version = environmentVersionFromRow(versionRow(v1Fixture), logger);
      expect<object>(version.content).toEqual(v1ContentWithoutConnectors);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.[0]).toMatchObject({ connectorIds: ["datadog"] });
      expect(String(warnings[0]?.[1])).toContain(
        'import { datadog } from "@scarn/sdk/connectors"',
      );
    },
  );

  concurrentTest("reads the v2 fixture as stored, without a warning", () => {
    const { logger, warnings } = recordingLogger();
    const version = environmentVersionFromRow(versionRow(v2Fixture), logger);
    expect<object>(version.content).toEqual(v2Fixture.contentJson);
    expect(warnings).toEqual([]);
  });

  concurrentTest("reads the v2 image runtime fixture as stored", () => {
    const { logger, warnings } = recordingLogger();
    const version = environmentVersionFromRow(
      versionRow(v2ImageFixture),
      logger,
    );
    expect<object>(version.content).toEqual(v2ImageFixture.contentJson);
    expect(warnings).toEqual([]);
  });

  concurrentTest("reads the v2 fixture without inputsSchemaJson", () => {
    const read = readStoredEnvironmentContent(2, v2Fixture);
    if (!read.success) throw new Error(read.reason);
    expect(read.value.inputsSchemaJson).toBeUndefined();
  });

  concurrentTest("reads the v2 inputs fixture as stored", () => {
    const { logger, warnings } = recordingLogger();
    const version = environmentVersionFromRow(
      versionRow(v2InputsFixture),
      logger,
    );
    expect<object>(version.content).toEqual(v2InputsFixture.contentJson);
    expect(warnings).toEqual([]);
  });

  concurrentTest(
    "reads inputs the write schema rejects but the worker can use",
    () => {
      const read = readStoredEnvironmentContent(2, {
        contentJson: {
          inputsSchemaJson: {
            type: "object",
            properties: { apiToken: { type: "string", examples: ["x"] } },
          },
        },
      });
      expect(read.success).toBe(true);
    },
  );

  for (const [label, inputsSchemaJson] of [
    ["not an object schema", { type: "string" }],
    [
      "a non-string property",
      { type: "object", properties: { port: { type: "number" } } },
    ],
    [
      "open additional properties",
      { type: "object", additionalProperties: true },
    ],
    ["required that is not a list", { type: "object", required: "a" }],
  ] as const) {
    concurrentTest(`rejects inputsSchemaJson with ${label}`, () => {
      const read = readStoredEnvironmentContent(2, {
        contentJson: { inputsSchemaJson },
      });
      expect(read.success).toBe(false);
      if (!read.success) expect(read.reason).toContain("inputsSchemaJson");
    });
  }

  concurrentTest("reads a v1 row with an unknown connector id", () => {
    const { logger, warnings } = recordingLogger();
    const version = environmentVersionFromRow(
      versionRow({
        schemaVersion: 1,
        contentJson: { connectors: ["retired-connector"] },
      }),
      logger,
    );
    expect<object>(version.content).toEqual({});
    expect(String(warnings[0]?.[1])).toContain("retired-connector");
  });

  concurrentTest("strips connectors from a v2 row", () => {
    const read = readStoredEnvironmentContent(2, {
      contentJson: { description: "Frontend", connectors: ["datadog"] },
    });
    expect(read).toEqual({ success: true, value: { description: "Frontend" } });
  });

  concurrentTest(
    "strips a branch from content stored before it was removed",
    () => {
      const read = readStoredEnvironmentContent(1, {
        contentJson: { description: "Frontend", branch: "main" },
      });
      expect(read).toEqual({
        success: true,
        value: { description: "Frontend" },
      });
    },
  );

  concurrentTest("reads a var without applies as agent", () => {
    const read = readStoredEnvironmentContent(1, {
      contentJson: {
        vars: [{ name: "A", source: "value", value: "1", secret: false }],
      },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value.vars?.[0]?.applies).toBe("agent");
  });

  concurrentTest("rejects an unknown schema version", () => {
    const read = readStoredEnvironmentContent(
      CURRENT_ENVIRONMENT_CONTENT_SCHEMA_VERSION + 1,
      { contentJson: {} },
    );
    expect(read.success).toBe(false);
  });

  concurrentTest("the row mapper fails on unreadable content", () => {
    expect(() =>
      environmentVersionFromRow({
        id: createUuidV7(),
        environmentId: createUuidV7(),
        version: 1,
        schemaVersion: 1,
        contentJson: { runtime: { kind: "spaceship" } },
        contentHash: "hash",
        createdByUserId: createUuidV7(),
        createdAt: new Date(),
      }),
    ).toThrow(/unreadable/);
  });
});
