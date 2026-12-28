/**
 * Stored `project_connectors` rows stay readable as the definition contract
 * evolves. Rows are written directly, bypassing the entity, to stand in for
 * connectors pushed by older code. See `docs/persistence/json-columns.md`.
 */
import { describe, expect } from "bun:test";
import type { Logger } from "@scarn/observability/logging";
import { getDb } from "@/lib/db";
import { projectConnectors, projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleProjectConnectorRepo } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";
import v1LocalFixture from "../fixtures/v1-local.json";

const recordingLogger = () => {
  const errors: unknown[][] = [];
  const logger = {
    error: (...args: unknown[]) => errors.push(args),
  } as unknown as Logger;
  return { logger, errors };
};

const insertRow = async (
  projectId: UuidV7,
  connectorId: string,
  fixture: { schemaVersion: number; definition: object },
): Promise<UuidV7> => {
  const id = createUuidV7();
  await getDb()
    .insert(projectConnectors)
    .values({
      id,
      projectId,
      connectorId,
      definition: fixture.definition,
      schemaVersion: fixture.schemaVersion,
      contentHash: "stored-hash",
      pushedAt: new Date("2026-12-01T00:00:00.000Z"),
      pushedByUserId: createUuidV7(),
    });
  return id;
};

describe("project connector stored definition compatibility", () => {
  concurrentTest(
    "reads each v1 fixture row, skips an unreadable one in lists and throws on it alone",
    async () => {
      const projectId = createUuidV7();
      await getDb()
        .insert(projects)
        .values({
          id: projectId,
          name: "Stored project connectors",
          slug: `stored-project-connectors-${crypto.randomUUID()}`,
          gitUrl: "https://github.com/example/test-project.git",
          createdByUserId: createUuidV7(),
          orgId: createUuidV7(),
        });
      const { logger, errors } = recordingLogger();
      const repo = new DrizzleProjectConnectorRepo(logger);

      const acmeId = await insertRow(projectId, "acme-incidents", v1Fixture);
      await insertRow(projectId, "team-tracker", v1LocalFixture);
      const unreadableId = await insertRow(projectId, "broken", {
        schemaVersion: 1,
        definition: { id: "broken", backend: { type: "smtp" } },
      });

      const listed = await repo.listByProject(projectId);
      expect(listed.map((connector) => connector.connectorId)).toEqual([
        "acme-incidents",
        "team-tracker",
      ]);
      expect<object | undefined>(listed[1]?.definition).toEqual(
        v1LocalFixture.definition,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]?.[0]).toMatchObject({
        table: "project_connectors",
        id: unreadableId,
      });

      const acme = await repo.findById(acmeId);
      expect<object | undefined>(acme?.definition).toEqual(
        v1Fixture.definition,
      );
      expect(acme?.contentHash).toBe("stored-hash");
      let unreadable: Error | null = null;
      try {
        await repo.findById(unreadableId);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        unreadable = error;
      }
      expect(unreadable).toMatchObject({
        code: "PROJECT_CONNECTOR_ROW_UNREADABLE",
      });
    },
  );
});
