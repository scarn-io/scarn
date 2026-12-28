import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import {
  ProjectConnectorEntity,
  type ProjectConnectorDefinitionDocument,
} from "@/connections/project-connector/domain/project-connector-entity";
import { DrizzleProjectConnectorRepo } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { getDb } from "@/lib/db";
import {
  managedMcpConnections,
  projectConnectors,
  projects,
} from "@/lib/db/schema";
import { CoreValidationError } from "@/lib/errors";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";

/**
 * `managed_mcp_connections.project_connector_id` against real Postgres: it
 * round-trips, can't be set together with `preset`, and is cleared when its
 * project connector row is deleted.
 */

const NOW = new Date("2026-12-28T12:00:00.000Z");
const NOTION = managedConnectionDefinitionFromPreset("notion");

const createProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Connection project connector",
      slug: `connection-project-connector-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

describe("managed connection project connector", () => {
  const connectionRepo = new DrizzleManagedConnectionRepo();
  const projectConnectorRepo = new DrizzleProjectConnectorRepo();

  const pushConnector = async (projectId: UuidV7) => {
    const connector = ProjectConnectorEntity.create({
      projectId,
      definition:
        v1Fixture.definition as unknown as ProjectConnectorDefinitionDocument,
      pushedByUserId: createUuidV7(),
      now: NOW,
    });
    await getDb().transaction(
      async (tx) =>
        await projectConnectorRepo.replaceForPush(
          { projectId, pushed: [connector], now: NOW },
          tx,
        ),
    );
    return connector;
  };

  const newConnection = (projectId: UuidV7, projectConnectorId: UuidV7) =>
    ManagedConnectionEntity.create({
      projectId,
      ...NOTION,
      name: "acme-incidents",
      label: "Acme Incidents",
      preset: null,
      projectConnectorId,
      server: { ...NOTION.server, resource: "https://us.acme.example/mcp" },
      now: NOW,
    });

  concurrentTest("round-trips and is found by project connector", async () => {
    const projectId = await createProject();
    const connector = await pushConnector(projectId);
    const connection = newConnection(projectId, connector.id);
    await connectionRepo.insert(connection);
    await connectionRepo.insert(
      ManagedConnectionEntity.create({ projectId, ...NOTION, now: NOW }),
    );

    const reloaded = await connectionRepo.findById(projectId, connection.id);
    const found = await connectionRepo.listByProjectConnectorIds(projectId, [
      connector.id,
    ]);
    const elsewhere = await connectionRepo.listByProjectConnectorIds(
      await createProject(),
      [connector.id],
    );

    expect(reloaded?.projectConnectorId).toBe(connector.id);
    expect(reloaded?.preset).toBeNull();
    expect(found.map((row) => row.id)).toEqual([connection.id]);
    expect(elsewhere).toEqual([]);
    expect(
      await connectionRepo.listByProjectConnectorIds(projectId, []),
    ).toEqual([]);
  });

  concurrentTest("the entity rejects a preset and a project connector", () => {
    expect(() =>
      ManagedConnectionEntity.create({
        projectId: createUuidV7(),
        ...NOTION,
        projectConnectorId: createUuidV7(),
        now: NOW,
      }),
    ).toThrow(CoreValidationError);
  });

  concurrentTest(
    "the database rejects a preset and a project connector",
    async () => {
      const projectId = await createProject();
      const connector = await pushConnector(projectId);
      const connection = newConnection(projectId, connector.id);
      await connectionRepo.insert(connection);

      const update = getDb()
        .update(managedMcpConnections)
        .set({ preset: "notion" })
        .where(eq(managedMcpConnections.id, connection.id));

      let failure: Error | null = null;
      try {
        await update;
      } catch (caught) {
        if (!(caught instanceof Error)) throw caught;
        failure = caught;
      }
      expect(String(failure?.cause)).toContain(
        "managed_mcp_connections_source_check",
      );
    },
  );

  concurrentTest(
    "deleting the project connector leaves the connection without one",
    async () => {
      const projectId = await createProject();
      const connector = await pushConnector(projectId);
      const connection = newConnection(projectId, connector.id);
      await connectionRepo.insert(connection);

      await getDb()
        .delete(projectConnectors)
        .where(eq(projectConnectors.id, connector.id));

      const reloaded = await connectionRepo.findById(projectId, connection.id);
      if (reloaded === null) throw new Error("connection was deleted");
      expect(reloaded.projectConnectorId).toBeNull();
      expect(reloaded.state).toBe("disconnected");
      expect(
        await connectionRepo.saveIfVersion(
          reloaded.startConnect(NOW),
          reloaded.version,
        ),
      ).toBe(true);
    },
  );
});
