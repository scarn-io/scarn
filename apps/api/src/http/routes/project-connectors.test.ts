import { Elysia } from "elysia";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { getIdentityAuth } from "@scarn/identity";
import { CoreError } from "@scarn/core/lib/errors";
import { createAppContext } from "@scarn/core/lib/di";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { ProjectMembership } from "@scarn/core/projects/project/domain/project-membership";
import {
  ManagedConnectionEntity,
  type ManagedConnectionEntity as ManagedConnectionEntityType,
} from "@scarn/core/connections/managed-mcp-connection/domain/managed-connection-entity";
import type { ManagedConnectionRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-repo";
import type { ManagedConnectionEventRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-event-repo";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import { managedConnectionDefinitionFromPreset } from "@scarn/core/connections/managed-mcp-connection/infra/managed-connection-presets";
import type { ProjectConnectorContract } from "@scarn/core/connections/managed-mcp-connection/contracts/project-connector-contracts";
import type { ManagedConfidentialClients } from "@scarn/core/connections/managed-mcp-connection/application/managed-confidential-clients";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import type { ProjectConnectorRepo } from "@scarn/core/connections/project-connector/application/project-connector-repo";
import { ProjectConnectorEntity } from "@scarn/core/connections/project-connector/domain/project-connector-entity";
import { apiErrorHandler } from "../error-handler";
import { REQUIRED_AUTH_ENV, restoreEnv } from "../../test/fake-session";
import { createProjectConnectorRoutes } from "./project-connectors";

const USER_HEADER = "x-test-user-id";
const NOW = new Date("2026-12-15T12:00:00.000Z");

const projectId = createUuidV7();
const memberId = createUuidV7();
const outsiderId = createUuidV7();

const fakeUserAuthz = (actorId: UuidV7): UserAuthorizationService => ({
  actorId,
  hasProjectPermission: () => Promise.resolve(false),
  requireProjectMember: (requested) =>
    requested === projectId && actorId === memberId
      ? Promise.resolve(
          ProjectMembership.create({
            projectId,
            userId: memberId,
            role: "member",
          }),
        )
      : Promise.reject(
          new CoreError({
            code: "PROJECT_NOT_FOUND",
            message: "Project not found",
            status: 404,
          }),
        ),
  requirePermissionOnProject: () => {
    throw new Error("requirePermissionOnProject is not used here");
  },
  requireProjectPermission: () =>
    Promise.reject(new Error("requireProjectPermission is not used here")),
});

const connectingConnection = (
  ...args: Parameters<typeof managedConnectionDefinitionFromPreset>
): ManagedConnectionEntityType =>
  ManagedConnectionEntity.create({
    ...managedConnectionDefinitionFromPreset(...args),
    projectId,
    now: NOW,
  }).startConnect(NOW);

const projectConnector = (
  definition: ProjectConnectorEntity["definition"],
  orphanedAt: Date | null = null,
): ProjectConnectorEntity => {
  const created = ProjectConnectorEntity.create({
    projectId,
    definition,
    pushedByUserId: memberId,
    now: NOW,
  });
  return orphanedAt === null
    ? created
    : ProjectConnectorEntity.rehydrate({
        id: created.id,
        projectId: created.projectId,
        connectorId: created.connectorId,
        definition: created.definition,
        contentHash: created.contentHash,
        pushedAt: created.pushedAt,
        pushedByUserId: created.pushedByUserId,
        orphanedAt,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      });
};

const buildApp = (
  connections: ManagedConnectionEntityType[],
  overrideCounts: Record<string, number> = {},
  confidentialClientIds: Record<string, string> = {},
  projectConnectors: ProjectConnectorEntity[] = [],
) =>
  new Elysia()
    .onError((context) => apiErrorHandler(context))
    .use(
      createProjectConnectorRoutes(
        createAppContext({
          createUserAuthorizationService: fakeUserAuthz,
          managedConnectionRepo: {
            listByProject: (requested: UuidV7) =>
              Promise.resolve(requested === projectId ? connections : []),
          } as unknown as ManagedConnectionRepo,
          managedConnectionEventRepo: {
            listByConnection: () => Promise.resolve([]),
          } as unknown as ManagedConnectionEventRepo,
          usernameReader: {
            loadUsernamesByUserId: () => Promise.resolve(new Map()),
          } as unknown as UsernameReader,
          timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
          managedConfidentialClients: {
            clientIdFor: (connectorId: string) =>
              Promise.resolve(confidentialClientIds[connectorId] ?? null),
          } as unknown as ManagedConfidentialClients,
          machineRepo: {
            countOverridesByProject: (requested: UuidV7) =>
              Promise.resolve(requested === projectId ? overrideCounts : {}),
          } as unknown as MachineRepo,
          projectConnectorRepo: {
            listByProject: (requested: UuidV7) =>
              Promise.resolve(requested === projectId ? projectConnectors : []),
          } as unknown as ProjectConnectorRepo,
        }),
      ),
    );

const list = (app: ReturnType<typeof buildApp>, userId?: UuidV7) =>
  app.handle(
    new Request(`http://localhost/projects/${projectId}/connectors`, {
      headers: userId === undefined ? {} : { [USER_HEADER]: userId },
    }),
  );

const listOk = async (app: ReturnType<typeof buildApp>) => {
  const res = await list(app, memberId);
  expect(res.status).toBe(200);
  const body = (await res.json()) as ProjectConnectorContract[];
  return (id: string) => {
    const connector = body.find((entry) => entry.id === id);
    if (connector === undefined) throw new Error(`no connector ${id}`);
    return connector;
  };
};

describe("GET /projects/:projectId/connectors", () => {
  const savedEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const [key, value] of Object.entries(REQUIRED_AUTH_ENV)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] ??= value;
    }
  });

  afterAll(() => {
    for (const [key, value] of savedEnv) {
      restoreEnv(key, value);
    }
  });

  beforeEach(() => {
    spyOn(getIdentityAuth().api, "getSession").mockImplementation((({
      headers,
    }: {
      headers: Headers;
    }) => {
      const userId = headers.get(USER_HEADER);
      if (!userId) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        user: { id: userId, email: "member@example.com" },
        session: { id: "session-1", userId },
      });
    }) as never);
  });

  afterEach(() => {
    mock.restore();
  });

  test("lists every catalog connector once", async () => {
    const res = await list(buildApp([]), memberId);

    expect(res.status).toBe(200);
    const body = (await res.json()) as ProjectConnectorContract[];
    const ids = body.map((connector) => connector.id);
    for (const id of ["datadog", "github-mcp", "notion", "playwright"]) {
      expect(ids).toContain(id);
    }
    expect(new Set(body.map((connector) => connector.id)).size).toBe(
      body.length,
    );
    expect(body.every((connector) => connector.connection === null)).toBe(true);
    expect(
      body.every(
        (connector) => connector.source === "catalog" && !connector.orphaned,
      ),
    ).toBe(true);
  });

  test("lists project connectors after the catalog, with their machine overrides", async () => {
    const res = await list(
      buildApp([], { acme: 3 }, {}, [
        projectConnector({
          id: "acme",
          label: "Acme",
          description: "Acme tools.",
          options: [],
          backend: { type: "mcp-remote", url: "https://acme.example/mcp" },
          auth: [
            {
              id: "token",
              type: "apiKey",
              label: "Token",
              fields: [{ name: "token", label: "Token", env: "ACME_TOKEN" }],
              headers: { Authorization: "Bearer {token}" },
            },
          ],
        }),
        projectConnector(
          {
            id: "local-tool",
            label: "Local tool",
            description: "Runs locally.",
            options: [],
            backend: { type: "mcp-local", command: ["local-tool"] },
          },
          NOW,
        ),
      ]),
      memberId,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as ProjectConnectorContract[];
    expect(body.slice(-2)).toMatchObject([
      {
        id: "acme",
        source: "project",
        orphaned: false,
        signsIn: true,
        isSetOnEachMachine: false,
        oauthStartable: false,
        connection: null,
        machineOverrides: 3,
        auth: [{ id: "token", type: "apiKey", available: true }],
      },
      {
        id: "local-tool",
        source: "project",
        orphaned: true,
        signsIn: false,
        isSetOnEachMachine: true,
        auth: [],
        machineOverrides: 0,
      },
    ]);
    expect(
      body.slice(0, -2).every((connector) => connector.source === "catalog"),
    ).toBe(true);
  });

  test("an OAuth connector with a usable preset can be started", async () => {
    const connector = (await listOk(buildApp([])))("notion");

    expect(connector).toMatchObject({
      label: "Notion",
      isSetOnEachMachine: false,
      signsIn: true,
      oauthStartable: true,
      options: [],
    });
    expect(connector.auth[0]).toEqual({
      id: "oauth",
      type: "oauth",
      label: null,
      fields: [],
      available: true,
      unavailableReason: null,
      unavailableMessage: null,
    });
  });

  test("Datadog shows its site option, its OAuth held back and its key methods available", async () => {
    const connector = (await listOk(buildApp([])))("datadog");

    expect(connector.oauthStartable).toBe(false);
    expect(connector.options).toHaveLength(1);
    expect(connector.options[0]).toMatchObject({
      name: "site",
      env: "DD_SITE",
      default: "datadoghq.com",
    });
    expect(connector.options[0]?.choices["datadoghq.eu"]).toBe("EU1");
    expect(connector.auth.map((method) => method.id)).toEqual([
      "oauth",
      "token",
      "keys",
    ]);
    expect(connector.auth[0]).toMatchObject({
      type: "oauth",
      available: false,
      unavailableReason: "oauth_unavailable",
    });
    expect(connector.auth[0]?.unavailableMessage).toContain("Datadog");
    for (const method of connector.auth.slice(1)) {
      expect(method).toMatchObject({
        type: "apiKey",
        available: true,
        unavailableReason: null,
      });
    }
    expect(
      connector.auth.find((method) => method.id === "keys")?.fields,
    ).toEqual([
      { name: "apiKey", label: "API key", env: "DD_API_KEY" },
      { name: "appKey", label: "Application key", env: "DD_APPLICATION_KEY" },
    ]);
  });

  test("GitHub's OAuth can't be started until the operator sets its client", async () => {
    const connector = (await listOk(buildApp([])))("github-mcp");

    expect(connector.oauthStartable).toBe(false);
    expect(
      connector.auth.find((method) => method.type === "oauth"),
    ).toMatchObject({
      available: false,
      unavailableReason: "oauth_not_configured",
    });
    expect(
      connector.auth.find((method) => method.type === "oauth")
        ?.unavailableMessage,
    ).toContain("operator hasn't configured");
  });

  test("GitHub's OAuth is available once the operator sets its client", async () => {
    const connector = (
      await listOk(buildApp([], {}, { github: "Iv1.operator" }))
    )("github-mcp");

    expect(connector.oauthStartable).toBe(true);
    expect(
      connector.auth.find((method) => method.type === "oauth"),
    ).toMatchObject({
      available: true,
      unavailableReason: null,
      unavailableMessage: null,
    });
  });

  test("Slack's OAuth stays held back", async () => {
    const connector = (await listOk(buildApp([])))("slack");

    expect(
      connector.auth.find((method) => method.type === "oauth"),
    ).toMatchObject({
      available: false,
      unavailableReason: "oauth_unavailable",
    });
  });

  test("Playwright is set on each machine", async () => {
    const connector = (await listOk(buildApp([])))("playwright");

    expect(connector).toMatchObject({
      isSetOnEachMachine: true,
      signsIn: false,
      oauthStartable: false,
      connection: null,
    });
    expect(connector.auth).toEqual([]);
  });

  test("shows the project's connection made from a connector", async () => {
    const connection = connectingConnection("notion");

    const notion = (await listOk(buildApp([connection])))("notion");

    expect(notion.connection).toEqual({
      id: connection.id,
      name: "notion",
      state: "connecting",
      reasonCode: null,
      method: "oauth",
      optionChoices: {},
      fields: null,
    });
  });

  test("prefers the connection named after the connector", async () => {
    const other = connectingConnection("linear", "team-linear");
    const named = connectingConnection("linear");

    const linear = (await listOk(buildApp([other, named])))("linear");

    expect(linear.connection?.id).toBe(named.id);
  });

  test("counts the machines using their own key for each connector", async () => {
    const connector = await listOk(buildApp([], { datadog: 2 }));

    expect(connector("datadog").machineOverrides).toBe(2);
    expect(connector("notion").machineOverrides).toBe(0);
  });

  test("a non-member gets 404", async () => {
    const res = await list(buildApp([]), outsiderId);

    expect(res.status).toBe(404);
  });

  test("an anonymous caller gets 404", async () => {
    const res = await list(buildApp([]));

    expect(res.status).toBe(404);
  });
});
