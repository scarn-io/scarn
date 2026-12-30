import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { HttpConnectionDefinition } from "@/connections/managed-mcp-connection/contracts/http-connection-definition";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import type { ManagedHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import {
  DrizzleManagedConnectionRepo,
  managedConnectionFromRow,
} from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { managedConnectionToRow } from "@/connections/managed-mcp-connection/infra/managed-connection-row-mapper";
import { getDb } from "@/lib/db";
import { CoreError } from "@/lib/errors";
import { managedMcpConnections, projects } from "@/lib/db/schema";
import { noopLogger } from "@scarn/observability/logging";
import { concurrentTest } from "tests/utils";
import v4HttpKey from "../fixtures/http-definition/v4-http-key.json";

const NOW = new Date("2026-12-27T12:00:00.000Z");
const BASE_URL = "https://api.acme.example/v2";

const definition = v4HttpKey.expected
  .httpDefinition as unknown as HttpConnectionDefinition;

const httpServer = (
  overrides: Partial<HttpConnectionDefinition> = {},
): ManagedHttpConnectionServer => ({
  kind: "http",
  resource: overrides.baseUrl ?? BASE_URL,
  definition: { ...definition, ...overrides },
});

const createProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "HTTP connection storage project",
      slug: `http-connection-storage-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const httpConnection = (
  projectId: UuidV7,
  name: string,
  server: ManagedHttpConnectionServer = httpServer(),
) =>
  ManagedConnectionEntity.create({
    projectId,
    name,
    label: name,
    preset: null,
    server,
    now: NOW,
  }).useKey({
    method: "custom",
    optionChoices: {},
    keyFields: { token: { project: "ACME_API_TOKEN" } },
    keyHeaders: { Authorization: "Bearer {token}" },
    server,
    savedByUserId: createUuidV7(),
    now: NOW,
  });

const errorCode = async (write: () => Promise<unknown>) => {
  try {
    await write();
    return null;
  } catch (error) {
    if (error instanceof CoreError) return error.code;
    throw error;
  }
};

/** The Postgres constraint a failed write broke, if it broke one. */
const constraintOf = async (write: () => Promise<unknown>) => {
  try {
    await write();
    return null;
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause;
    return cause?.constraint ?? (error as { constraint?: string }).constraint;
  }
};

describe("HTTP connection storage", () => {
  const repo = new DrizzleManagedConnectionRepo();

  concurrentTest(
    "a ready HTTP key connection round-trips through the repo",
    async () => {
      const projectId = await createProject();
      const connection = httpConnection(projectId, "acme");
      await repo.insert(connection);

      const reloaded = await repo.loadByName(projectId, "acme");
      expect(reloaded?.toJSON()).toEqual(connection.toJSON());
      expect(reloaded?.state).toBe("ready");
      expect(reloaded?.server).toEqual(httpServer());

      const [row] = await getDb()
        .select()
        .from(managedMcpConnections)
        .where(eq(managedMcpConnections.id, connection.id));
      expect(row).toMatchObject({
        kind: "http",
        resource: BASE_URL,
        issuerOrigin: null,
        clientRegistration: null,
        schemaVersion: 4,
      });
    },
  );

  concurrentTest("an HTTP connection's definition is updated", async () => {
    const projectId = await createProject();
    const connection = httpConnection(projectId, "acme");
    await repo.insert(connection);

    const server = httpServer({ readOnly: false, requestTool: true });
    const updated = connection.useKey({
      method: "custom",
      optionChoices: {},
      keyFields: { token: { project: "ACME_API_TOKEN" } },
      keyHeaders: { Authorization: "Bearer {token}" },
      server,
      savedByUserId: createUuidV7(),
      now: NOW,
    });
    expect(await repo.saveIfVersion(updated, connection.version)).toBe(true);

    expect((await repo.findById(projectId, connection.id))?.server).toEqual(
      server,
    );
  });

  concurrentTest(
    "two HTTP connections in one project may share a base URL, but not a name",
    async () => {
      const projectId = await createProject();
      await repo.insert(httpConnection(projectId, "acme-read"));
      await repo.insert(httpConnection(projectId, "acme-write"));

      const names = (await repo.listByProject(projectId)).map(
        (connection) => connection.name,
      );
      expect(names.sort()).toEqual(["acme-read", "acme-write"]);
      expect(
        await errorCode(() =>
          repo.insert(httpConnection(projectId, "acme-read")),
        ),
      ).toBe("MANAGED_CONNECTION_EXISTS");
    },
  );

  concurrentTest(
    "an HTTP connection doesn't take its base URL from MCP connections",
    async () => {
      const projectId = await createProject();
      await repo.insert(httpConnection(projectId, "acme-http"));
      expect(await repo.loadByResource(projectId, BASE_URL)).toBeNull();

      const mcp = ManagedConnectionEntity.create({
        projectId,
        name: "acme-mcp",
        label: "Acme MCP",
        preset: null,
        server: {
          resource: BASE_URL,
          issuerOrigin: "https://auth.acme.example",
          clientRegistration: "dcr",
        },
        now: NOW,
      });
      await repo.insert(mcp);
      expect((await repo.loadByResource(projectId, BASE_URL))?.id).toBe(mcp.id);
    },
  );

  concurrentTest(
    "two MCP connections in one project still can't share a URL",
    async () => {
      const projectId = await createProject();
      const mcp = (name: string) =>
        ManagedConnectionEntity.create({
          projectId,
          name,
          label: name,
          preset: null,
          server: {
            resource: "https://mcp.acme.example/mcp",
            issuerOrigin: "https://auth.acme.example",
            clientRegistration: "dcr",
          },
          now: NOW,
        });
      await repo.insert(mcp("acme-one"));
      expect(await errorCode(() => repo.insert(mcp("acme-two")))).toBe(
        "MANAGED_CONNECTION_EXISTS",
      );
    },
  );

  concurrentTest(
    "the kind check refuses an HTTP row with an issuer, an HTTP row without a definition and an MCP row without an issuer",
    async () => {
      const projectId = await createProject();
      const row = managedConnectionToRow(httpConnection(projectId, "acme"));
      const insert = (values: Partial<typeof row>) =>
        constraintOf(() =>
          getDb()
            .insert(managedMcpConnections)
            .values({ ...row, id: createUuidV7(), ...values }),
        );

      expect(await insert({ issuerOrigin: "https://auth.acme.example" })).toBe(
        "managed_mcp_connections_kind_shape_check",
      );
      expect(await insert({ clientRegistration: "dcr" })).toBe(
        "managed_mcp_connections_kind_shape_check",
      );
      expect(await insert({ httpDefinition: null })).toBe(
        "managed_mcp_connections_kind_shape_check",
      );
      expect(await insert({ kind: "mcp" })).toBe(
        "managed_mcp_connections_kind_shape_check",
      );
    },
  );

  concurrentTest(
    "a v3 MCP row written before HTTP connections reads as an MCP connection",
    async () => {
      const projectId = await createProject();
      const id = createUuidV7();
      await getDb().insert(managedMcpConnections).values({
        id,
        projectId,
        name: "notion",
        label: "Notion",
        resource: "https://mcp.notion.com/mcp",
        issuerOrigin: "https://mcp.notion.com",
        clientRegistration: "dcr",
        optionChoices: {},
        schemaVersion: 3,
        state: "disconnected",
      });
      const [row] = await getDb()
        .select()
        .from(managedMcpConnections)
        .where(eq(managedMcpConnections.id, id));
      if (!row) throw new Error("row not written");
      expect(row.kind).toBe("mcp");
      const connection = managedConnectionFromRow(row, noopLogger);
      expect(connection.server).toEqual({
        resource: "https://mcp.notion.com/mcp",
        issuerOrigin: "https://mcp.notion.com",
        clientRegistration: "dcr",
      });
    },
  );
});
