import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projectConnectors, projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import type { PutProjectConnectorsInput } from "@/connections/project-connector/contracts/project-connector-push-contracts";
import { putProjectConnectors } from "@/connections/project-connector/application/put-project-connectors";
import { DrizzleProjectConnectorRepo } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { DrizzleManagedConnectionEventRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-event-repo";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { CoreError } from "@/lib/errors";
import type { TimeProvider } from "@/lib/time-provider";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";

/**
 * `putProjectConnectors` against real Postgres: insert and overwrite by
 * connector id, unchanged definitions, orphaning and un-orphaning, and the
 * checks that fail the whole push.
 */

const createProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Project connectors",
      slug: `project-connectors-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const authz = (
  actorId: UuidV7,
  permissions: string[] = [],
): UserAuthorizationService => {
  const grant = {
    orgId: createUuidV7(),
    membership: null,
    isPublicNonMemberGrant: false,
  };
  return {
    actorId,
    hasProjectPermission: () => Promise.resolve(true),
    requireProjectPermission: (input) => {
      permissions.push(input.permission);
      return Promise.resolve(grant);
    },
    requirePermissionOnProject: () => grant,
    requireProjectMember: () => Promise.reject(new Error("unused")),
  };
};

const clock = (start: string) => {
  let now = new Date(start);
  const timeProvider: TimeProvider = { now: () => now } as TimeProvider;
  return {
    timeProvider,
    advance: (iso: string) => {
      now = new Date(iso);
    },
  };
};

const acme =
  v1Fixture.definition as unknown as PutProjectConnectorsInput["connectors"][number];
const wiki = {
  id: "wiki",
  label: "Wiki",
  description: "The team wiki.",
  options: [],
  backend: { type: "mcp-remote", url: "https://wiki.example.com/mcp" },
};

const rowsOf = async (projectId: UuidV7) =>
  await getDb()
    .select()
    .from(projectConnectors)
    .where(eq(projectConnectors.projectId, projectId))
    .orderBy(projectConnectors.connectorId);

const expectCoreError = async (run: Promise<object>, code: string) => {
  let error: Error | null = null;
  try {
    await run;
  } catch (caught) {
    if (!(caught instanceof Error)) throw caught;
    error = caught;
  }
  expect(error).toBeInstanceOf(CoreError);
  expect(error).toMatchObject({ code, status: 422 });
  return error as CoreError;
};

describe("putProjectConnectors", () => {
  const projectConnectorRepo = new DrizzleProjectConnectorRepo();
  const connectionDeps = {
    managedConnectionRepo: new DrizzleManagedConnectionRepo(),
    managedConnectionEventRepo: new DrizzleManagedConnectionEventRepo(),
    managedConnectionReach: { reaches: () => true },
  };

  concurrentTest(
    "inserts, keeps unchanged ones and overwrites changed ones",
    async () => {
      const projectId = await createProject();
      const userId = createUuidV7();
      const otherUserId = createUuidV7();
      const permissions: string[] = [];
      const { timeProvider, advance } = clock("2026-12-01T00:00:00.000Z");

      const first = await putProjectConnectors(
        { projectId, connectors: [acme, wiki] },
        {
          userAuthz: authz(userId, permissions),
          ...connectionDeps,
          projectConnectorRepo,
          timeProvider,
        },
      );
      expect(first).toEqual({
        published: ["acme-incidents", "wiki"],
        created: ["acme-incidents", "wiki"],
        unchanged: [],
        orphaned: [],
        reconnectRequired: [],
      });
      expect(permissions).toEqual(["pipelines:write"]);

      advance("2026-12-02T00:00:00.000Z");
      const changedWiki = { ...wiki, label: "Team wiki" };
      const second = await putProjectConnectors(
        { projectId, connectors: [changedWiki, acme] },
        {
          userAuthz: authz(otherUserId),
          projectConnectorRepo,
          timeProvider,
          ...connectionDeps,
        },
      );
      expect(second).toEqual({
        published: ["wiki"],
        created: [],
        unchanged: ["acme-incidents"],
        orphaned: [],
        reconnectRequired: [],
      });

      const [acmeRow, wikiRow] = await rowsOf(projectId);
      expect(acmeRow).toMatchObject({
        connectorId: "acme-incidents",
        schemaVersion: 1,
        pushedAt: new Date("2026-12-01T00:00:00.000Z"),
        pushedByUserId: userId,
        orphanedAt: null,
      });
      expect(acmeRow?.definition).toEqual(acme);
      expect(wikiRow).toMatchObject({
        connectorId: "wiki",
        pushedAt: new Date("2026-12-02T00:00:00.000Z"),
        pushedByUserId: otherUserId,
      });
      expect(wikiRow?.definition).toEqual(changedWiki);

      const listed = await projectConnectorRepo.listByProject(projectId);
      expect(listed.map((connector) => connector.connectorId)).toEqual([
        "acme-incidents",
        "wiki",
      ]);
      const wikiId = listed[1]?.id;
      if (wikiId === undefined) throw new Error("wiki is not listed");
      const found = await projectConnectorRepo.findById(wikiId);
      expect(found?.definition.label).toBe("Team wiki");
    },
  );

  concurrentTest(
    "orphans connectors a push leaves out and brings them back",
    async () => {
      const projectId = await createProject();
      const userId = createUuidV7();
      const { timeProvider, advance } = clock("2026-12-01T00:00:00.000Z");
      const deps = {
        userAuthz: authz(userId),
        ...connectionDeps,
        projectConnectorRepo,
        timeProvider,
      };
      await putProjectConnectors({ projectId, connectors: [acme, wiki] }, deps);

      advance("2026-12-02T00:00:00.000Z");
      expect(
        await putProjectConnectors({ projectId, connectors: [wiki] }, deps),
      ).toEqual({
        published: [],
        created: [],
        unchanged: ["wiki"],
        orphaned: ["acme-incidents"],
        reconnectRequired: [],
      });

      advance("2026-12-03T00:00:00.000Z");
      expect(
        await putProjectConnectors({ projectId, connectors: [] }, deps),
      ).toMatchObject({ orphaned: ["acme-incidents", "wiki"] });
      const orphanedRows = await rowsOf(projectId);
      expect(orphanedRows.map((row) => row.orphanedAt)).toEqual([
        new Date("2026-12-02T00:00:00.000Z"),
        new Date("2026-12-03T00:00:00.000Z"),
      ]);
      const listed = await projectConnectorRepo.listByProject(projectId);
      expect(listed.every((connector) => connector.isOrphaned)).toBe(true);

      advance("2026-12-04T00:00:00.000Z");
      expect(
        await putProjectConnectors({ projectId, connectors: [acme] }, deps),
      ).toEqual({
        published: [],
        created: [],
        unchanged: ["acme-incidents"],
        orphaned: ["wiki"],
        reconnectRequired: [],
      });
      const [acmeRow] = await rowsOf(projectId);
      expect(acmeRow).toMatchObject({
        orphanedAt: null,
        pushedAt: new Date("2026-12-01T00:00:00.000Z"),
      });
    },
  );

  concurrentTest(
    "refuses a catalog id and writes nothing from that push",
    async () => {
      const projectId = await createProject();
      const { timeProvider } = clock("2026-12-01T00:00:00.000Z");
      const deps = {
        userAuthz: authz(createUuidV7()),
        ...connectionDeps,
        projectConnectorRepo,
        timeProvider,
      };
      const error = await expectCoreError(
        putProjectConnectors(
          { projectId, connectors: [wiki, { ...wiki, id: "linear" }] },
          deps,
        ),
        "CONNECTOR_ID_RESERVED",
      );
      expect(error.message).toContain('"linear"');
      expect(error.meta).toEqual({ connectorId: "linear" });
      expect(await rowsOf(projectId)).toEqual([]);
    },
  );

  concurrentTest(
    "refuses a githubApp sign-in method and writes nothing from that push",
    async () => {
      const projectId = await createProject();
      const { timeProvider } = clock("2026-12-01T00:00:00.000Z");
      const deps = {
        userAuthz: authz(createUuidV7()),
        ...connectionDeps,
        projectConnectorRepo,
        timeProvider,
      };
      const error = await expectCoreError(
        putProjectConnectors(
          {
            projectId,
            connectors: [
              wiki,
              {
                ...wiki,
                id: "my-github",
                auth: [{ id: "app", type: "githubApp" }],
              },
            ],
          },
          deps,
        ),
        "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
      );
      expect(error.message).toContain('"my-github"');
      expect(error.message).toContain("auth.app");
      expect(error.meta).toMatchObject({ connectorId: "my-github" });
      expect(await rowsOf(projectId)).toEqual([]);
    },
  );

  concurrentTest(
    "refuses invalid and repeated definitions, naming each",
    async () => {
      const projectId = await createProject();
      const { timeProvider } = clock("2026-12-01T00:00:00.000Z");
      const deps = {
        userAuthz: authz(createUuidV7()),
        ...connectionDeps,
        projectConnectorRepo,
        timeProvider,
      };
      await putProjectConnectors({ projectId, connectors: [wiki] }, deps);

      const invalid = await expectCoreError(
        putProjectConnectors(
          {
            projectId,
            connectors: [
              acme,
              {
                ...wiki,
                options: [
                  {
                    name: "region",
                    label: "Region",
                    default: "ap",
                    choices: [{ value: "us", label: "US" }],
                  },
                ],
              },
              { label: "No id" },
            ],
          },
          deps,
        ),
        "PROJECT_CONNECTOR_INVALID",
      );
      expect(invalid.message).toContain(
        '"wiki": options.region: default "ap" is not a choice',
      );
      expect(invalid.message).toContain("at index 2");

      await expectCoreError(
        putProjectConnectors({ projectId, connectors: [wiki, wiki] }, deps),
        "PROJECT_CONNECTOR_DUPLICATE",
      );

      const rows = await rowsOf(projectId);
      expect(rows.map((row) => [row.connectorId, row.orphanedAt])).toEqual([
        ["wiki", null],
      ]);
    },
  );
});
