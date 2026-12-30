import { beforeAll, describe, expect } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { ProjectConnectorDefinitionBody } from "@/connections/project-connector/contracts/project-connector-definition-format";
import type { ProjectConnectorContract } from "@/connections/managed-mcp-connection/contracts/project-connector-contracts";
import { ManagedConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { managedConnectionDefinitionFromPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { DrizzleProjectConnectorRepo } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  addProjectMember,
  createEnvironmentsTestClient,
  createEnvironmentsTestProject,
  createEnvironmentsTestUser,
  type EnvironmentsTestUser,
} from "tests/pipeline-definitions/environment/integration/environment-test-support";
import v1Fixture from "../fixtures/v1.json";

/**
 * `PUT /api/projects/:projectId/connectors` and the project connectors in
 * `GET /api/projects/:projectId/connectors`, through the real app.
 */

type Connectors = ProjectConnectorDefinitionBody[];

const acme = v1Fixture.definition;
const NOTION = managedConnectionDefinitionFromPreset("notion");
const wiki: Connectors[number] = {
  id: "wiki",
  label: "Wiki",
  description: "The team wiki.",
  options: [],
  backend: { type: "mcp-local", command: ["wiki-mcp"] },
};

describe("project connectors routes", () => {
  const apiClient = createEnvironmentsTestClient();
  let owner: EnvironmentsTestUser;
  let reader: EnvironmentsTestUser;
  let readerProjectId: UuidV7;

  const newProject = async () =>
    await createEnvironmentsTestProject(apiClient, owner);

  const put = async (
    projectId: UuidV7,
    connectors: readonly object[],
    user: EnvironmentsTestUser = owner,
  ) =>
    await apiClient.api
      .projects({ projectId })
      .connectors.put(
        { connectors: connectors as Connectors },
        { headers: user.authHeaders },
      );

  const list = async (
    projectId: UuidV7,
    user: EnvironmentsTestUser = owner,
  ): Promise<ProjectConnectorContract[]> =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors.get({ headers: user.authHeaders }),
    );

  beforeAll(async () => {
    owner = await createEnvironmentsTestUser("connectors-owner");
    reader = await createEnvironmentsTestUser("connectors-reader");
    readerProjectId = await newProject();
    await addProjectMember(apiClient, readerProjectId, owner, reader, "read");
  });

  concurrentTest("stores a push and reports it", async () => {
    const projectId = await newProject();

    const first = await unwrapAsync(put(projectId, [acme, wiki]));
    const second = await unwrapAsync(put(projectId, [acme]));

    expect(first).toEqual({
      published: ["acme-incidents", "wiki"],
      created: ["acme-incidents", "wiki"],
      unchanged: [],
      orphaned: [],
      reconnectRequired: [],
    });
    expect(second).toEqual({
      published: [],
      created: [],
      unchanged: ["acme-incidents"],
      orphaned: ["wiki"],
      reconnectRequired: [],
    });
  });

  concurrentTest(
    "lists project connectors after the catalog, marking the orphaned",
    async () => {
      const projectId = await newProject();
      await unwrapAsync(put(projectId, [acme, wiki]));
      await unwrapAsync(put(projectId, [acme]));

      const body = await list(projectId);
      const firstProject = body.findIndex(
        (connector) => connector.source === "project",
      );

      expect(firstProject).toBeGreaterThan(0);
      expect(
        body
          .slice(0, firstProject)
          .every(
            (connector) =>
              connector.source === "catalog" && !connector.orphaned,
          ),
      ).toBe(true);
      expect(body.slice(firstProject).map((connector) => connector.id)).toEqual(
        ["acme-incidents", "wiki"],
      );
      expect(body[firstProject]).toEqual({
        id: "acme-incidents",
        source: "project",
        orphaned: false,
        label: "Acme Incidents",
        description: "Read and update incidents in Acme.",
        options: [
          {
            name: "region",
            label: "Region",
            env: "ACME_REGION",
            default: "us",
            choices: { us: "United States", eu: "Europe" },
          },
        ],
        auth: [
          {
            id: "token",
            type: "apiKey",
            label: "API token",
            fields: [{ name: "token", label: "Token", env: "ACME_TOKEN" }],
            available: true,
            unavailableReason: null,
            unavailableMessage: null,
          },
          {
            id: "oauth",
            type: "oauth",
            label: "Sign in with Acme",
            fields: [],
            available: false,
            unavailableReason: "oauth_unavailable",
            unavailableMessage:
              "Acme Incidents's OAuth client needs a loopback redirectUri (http://localhost, 127.0.0.1 or [::1]) for the CLI to sign in on",
          },
        ],
        signsIn: true,
        isSetOnEachMachine: false,
        oauthStartable: false,
        connection: null,
        machineOverrides: 0,
      });
      expect(body[firstProject + 1]).toMatchObject({
        id: "wiki",
        source: "project",
        orphaned: true,
        auth: [],
        signsIn: false,
        isSetOnEachMachine: true,
        connection: null,
      });
    },
  );

  concurrentTest(
    "keeps the authored order of methods and choices, and a new order is a change",
    async () => {
      const projectId = await newProject();
      await unwrapAsync(put(projectId, [acme]));
      const reordered = {
        ...acme,
        options: acme.options.map((option) => ({
          ...option,
          choices: [...option.choices].reverse(),
        })),
        auth: [...acme.auth].reverse(),
      };

      const before = (await list(projectId)).find(
        (connector) => connector.id === "acme-incidents",
      );
      const pushed = await unwrapAsync(put(projectId, [reordered]));
      const after = (await list(projectId)).find(
        (connector) => connector.id === "acme-incidents",
      );

      expect(before?.auth.map((method) => method.id)).toEqual([
        "token",
        "oauth",
      ]);
      expect(Object.keys(before?.options[0]?.choices ?? {})).toEqual([
        "us",
        "eu",
      ]);
      expect(pushed.published).toEqual(["acme-incidents"]);
      expect(after?.auth.map((method) => method.id)).toEqual([
        "oauth",
        "token",
      ]);
      expect(Object.keys(after?.options[0]?.choices ?? {})).toEqual([
        "eu",
        "us",
      ]);
    },
  );

  concurrentTest(
    "shows the connection made from a project connector",
    async () => {
      const projectId = await newProject();
      await unwrapAsync(put(projectId, [acme, wiki]));
      const stored = (
        await new DrizzleProjectConnectorRepo().listByProject(projectId)
      ).find((connector) => connector.connectorId === "acme-incidents");
      if (stored === undefined) throw new Error("acme-incidents not stored");
      const connection = ManagedConnectionEntity.create({
        projectId,
        ...NOTION,
        name: "acme-incidents",
        label: "Acme Incidents",
        preset: null,
        projectConnectorId: stored.id,
        server: { ...NOTION.server, resource: "https://us.acme.example/mcp" },
        now: new Date(),
      });
      await new DrizzleManagedConnectionRepo().insert(connection);

      const body = await list(projectId);

      expect(
        body.find((connector) => connector.id === "acme-incidents"),
      ).toMatchObject({
        source: "project",
        connection: {
          id: connection.id,
          name: "acme-incidents",
          state: "disconnected",
          fields: null,
        },
      });
      expect(
        body.find((connector) => connector.id === "wiki")?.connection,
      ).toBeNull();
      expect(
        body.find((connector) => connector.id === "notion")?.connection,
      ).toBeNull();
    },
  );

  concurrentTest(
    "lists the loopback redirect a supplied OAuth client signs in on",
    async () => {
      const projectId = await newProject();
      const loopback = {
        ...acme,
        auth: acme.auth.map((method) =>
          method.type === "oauth"
            ? {
                ...method,
                client: {
                  id: "acme-client-id",
                  redirectUri: "http://127.0.0.1:7777/callback",
                },
              }
            : method,
        ),
      };
      await unwrapAsync(put(projectId, [loopback]));

      const oauth = (await list(projectId))
        .find((connector) => connector.id === "acme-incidents")
        ?.auth.find((method) => method.type === "oauth");

      expect(oauth).toMatchObject({
        available: true,
        suppliedRedirectUri: "http://127.0.0.1:7777/callback",
      });
    },
  );

  concurrentTest("a reader can list but not push", async () => {
    const { error } = await put(readerProjectId, [acme], reader);

    expect(error?.status).toBe(403);
    expect(
      (await list(readerProjectId, reader)).some(
        (connector) => connector.source === "project",
      ),
    ).toBe(false);
  });

  const rejected: [string, Connectors, string][] = [
    ["a catalog id", [{ ...wiki, id: "linear" }], "CONNECTOR_ID_RESERVED"],
    ["an id sent twice", [wiki, wiki], "PROJECT_CONNECTOR_DUPLICATE"],
    [
      "a githubApp sign-in method",
      [{ ...wiki, auth: [{ id: "app", type: "githubApp" }] }],
      "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
    ],
    [
      "an invalid definition",
      [{ ...wiki, label: "" }],
      "PROJECT_CONNECTOR_INVALID",
    ],
  ];
  for (const [name, connectors, code] of rejected) {
    concurrentTest(`rejects ${name} with ${code}`, async () => {
      const projectId = await newProject();

      const { data, error } = await put(projectId, connectors);

      expect(data).toBeNull();
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({ code });
      expect(
        (await list(projectId)).some(
          (connector) => connector.source === "project",
        ),
      ).toBe(false);
    });
  }
});
