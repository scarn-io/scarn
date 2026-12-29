import { describe, expect } from "bun:test";
import {
  CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
  readStoredProjectConnectorDefinition,
} from "@/connections/project-connector/contracts/project-connector-definition-stored";
import { projectConnectorFromRow } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { parseProjectConnectorDefinition } from "@/connections/project-connector/application/parse-project-connector-definition";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";
import v1LocalFixture from "../fixtures/v1-local.json";

const row = (fixture: { schemaVersion: number; definition: object }) => ({
  id: createUuidV7(),
  projectId: createUuidV7(),
  connectorId: "acme-incidents",
  definition: fixture.definition,
  schemaVersion: fixture.schemaVersion,
  contentHash: "hash",
  pushedAt: new Date("2026-12-01T00:00:00.000Z"),
  pushedByUserId: createUuidV7(),
  orphanedAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("project connector definition stored read", () => {
  concurrentTest("reads each v1 fixture as stored", () => {
    for (const fixture of [v1Fixture, v1LocalFixture]) {
      const read = readStoredProjectConnectorDefinition(
        fixture.schemaVersion,
        fixture,
      );
      if (!read.success) throw new Error(read.reason);
      expect<object>(read.value).toEqual(fixture.definition);
    }
  });

  concurrentTest("the row mapper reads the newest fixture", () => {
    const connector = projectConnectorFromRow(row(v1Fixture));
    expect<object>(connector.definition).toEqual(v1Fixture.definition);
    expect(connector.isOrphaned).toBe(false);
    expect(CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION).toBe(1);
  });

  concurrentTest("does not re-apply the push rules", () => {
    const definition = {
      ...v1Fixture.definition,
      id: "linear",
      options: [
        {
          name: "region",
          label: "Region",
          default: "ap",
          choices: [{ value: "us", label: "US" }],
        },
      ],
    };
    expect(parseProjectConnectorDefinition(definition).success).toBe(false);
    expect(
      readStoredProjectConnectorDefinition(1, { definition }).success,
    ).toBe(true);
  });

  concurrentTest("an unknown version or broken document is unreadable", () => {
    const unknown = readStoredProjectConnectorDefinition(2, v1Fixture);
    expect(unknown.success).toBe(false);
    const broken = readStoredProjectConnectorDefinition(1, {
      definition: { ...v1Fixture.definition, backend: { type: "smtp" } },
    });
    expect(broken).toMatchObject({ success: false });
    if (!broken.success) expect(broken.reason).toContain("backend");
    expect(() =>
      projectConnectorFromRow(row({ schemaVersion: 1, definition: {} })),
    ).toThrow(/unreadable/);
  });
});
