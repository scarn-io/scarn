/**
 * A preset's discovery overrides (Google plan decision 8) are copied onto the
 * connection it creates, stored with the row and read back, and kept as the
 * connection moves through its states: state updates never rewrite them.
 */
import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  managedConnectionDefinitionOf,
  type ManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { parseGoogleIdentity } from "@/connections/managed-mcp-connection/infra/google-identity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";

const NOW = new Date("2026-12-26T12:00:00.000Z");
const PRESET_KEY = "fake-google-docs";

const PRESET: ManagedConnectionPreset = {
  label: "Fake Google Docs",
  resource: "https://docsmcp.example.test/mcp/v1self",
  issuerOrigin: "https://accounts.example.test",
  clientRegistration: "confidential",
  scopes: ["openid", "email"],
  discovery: { endpointOrigins: ["https://oauth2.example.test"] },
  authorizationParams: { access_type: "offline", prompt: "consent" },
  parseIdentity: parseGoogleIdentity,
  requireIssParameter: true,
  revokeReplacedGrants: true,
};

const createProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Managed connection preset discovery",
      slug: `managed-connection-preset-discovery-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

describe("a preset connection's discovery", () => {
  concurrentTest(
    "is stored, read back, and kept across state updates",
    async () => {
      const repo = new DrizzleManagedConnectionRepo();
      const projectId = await createProject();
      const connection = ManagedConnectionEntity.create({
        projectId,
        ...managedConnectionDefinitionOf(PRESET_KEY, PRESET, "docs"),
        now: NOW,
      });
      expect(connection.server).toEqual({
        resource: PRESET.resource,
        issuerOrigin: PRESET.issuerOrigin,
        clientRegistration: "confidential",
        confidentialConnector: PRESET_KEY,
        scopes: ["openid", "email"],
        discovery: { endpointOrigins: ["https://oauth2.example.test"] },
      });
      await repo.insert(connection);

      const loaded = await repo.findById(projectId, connection.id);
      expect(loaded?.preset).toBe(PRESET_KEY);
      expect(loaded?.server).toEqual(connection.server);

      const connecting = connection.startConnect(NOW);
      expect(await repo.saveIfVersion(connecting, connection.version)).toBe(
        true,
      );
      const reloaded = await repo.loadByName(projectId, "docs");
      expect(reloaded?.state).toBe("connecting");
      expect(reloaded?.server).toEqual(connection.server);
    },
  );
});
