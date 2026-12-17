import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { getDb } from "@/lib/db";
import { managedMcpConnections, projects } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";

const NOTION_CONNECTION = managedConnectionDefinitionFromPreset("notion");

const NOW = new Date("2026-12-15T12:00:00.000Z");

/** A connection's option choices in `managed_mcp_connections.option_choices`. */
describe("drizzle managed connection repo: option choices", () => {
  const connectionRepo = new DrizzleManagedConnectionRepo();
  const createProject = async (): Promise<UuidV7> => {
    const projectId = createUuidV7();
    await getDb()
      .insert(projects)
      .values({
        id: projectId,
        name: "Managed connection option choices project",
        slug: `managed-connection-choices-${crypto.randomUUID()}`,
        gitUrl: "https://github.com/example/test-project.git",
        createdByUserId: createUuidV7(),
        orgId: createUuidV7(),
      });
    return projectId;
  };

  concurrentTest(
    "a connection's option choices round-trip, and a row without any reads as none",
    async () => {
      const projectId = await createProject();
      const withChoices = ManagedConnectionEntity.create({
        projectId,
        name: "datadog",
        label: "Datadog",
        preset: "datadog",
        optionChoices: { site: "us5.datadoghq.com" },
        server: {
          resource: "https://mcp.us5.datadoghq.com/v1/mcp",
          issuerOrigin: "https://mcp.us5.datadoghq.com",
          clientRegistration: "dcr",
        },
        now: NOW,
      });
      const without = ManagedConnectionEntity.create({
        ...NOTION_CONNECTION,
        projectId,
        now: NOW,
      });
      await connectionRepo.insert(withChoices);
      await connectionRepo.insert(without);

      expect(
        (await connectionRepo.findById(projectId, withChoices.id))
          ?.optionChoices,
      ).toEqual({ site: "us5.datadoghq.com" });
      expect(
        (await connectionRepo.findById(projectId, without.id))?.optionChoices,
      ).toEqual({});
      const [stored] = await getDb()
        .select({
          optionChoices: managedMcpConnections.optionChoices,
          keyFields: managedMcpConnections.keyFields,
          method: managedMcpConnections.method,
          schemaVersion: managedMcpConnections.schemaVersion,
        })
        .from(managedMcpConnections)
        .where(eq(managedMcpConnections.id, without.id));
      expect(stored).toEqual({
        optionChoices: {},
        keyFields: null,
        method: "oauth",
        schemaVersion: 3,
      });
    },
  );
});
