import { beforeAll, describe, expect, test } from "bun:test";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  ProjectConnectorEntity,
  type ProjectConnectorDefinitionDocument,
} from "@/connections/project-connector/domain/project-connector-entity";
import { DrizzleProjectConnectorRepo } from "@/connections/project-connector/infra/drizzle-project-connector-repo";
import { getDb } from "@/lib/db";
import { createSecretsTestClient } from "tests/secrets/secret/integration/secret-test-support";
import {
  addWriteMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";

const TOKEN_VALUE = `acme-${crypto.randomUUID()}`;
const NOW = new Date("2026-12-28T12:00:00.000Z");
const ACME =
  v1Fixture.definition as unknown as ProjectConnectorDefinitionDocument;

/**
 * `PUT /projects/:projectId/connectors/:connectorId/key-connection` for a
 * project connector (ADR 0041, plan step 5b): the connection copies the
 * connector's resolved URL, header templates and fields, and points at it.
 */
describe("project connector key connect", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  const projectConnectorRepo = new DrizzleProjectConnectorRepo();
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const keyConnection = (connectorId = "acme-incidents") =>
    apiClient.api.projects({ projectId }).connectors({ connectorId })[
      "key-connection"
    ];
  const headers = () => ({ ...owner.authHeaders, origin });
  const tokenBody = {
    method: "token",
    optionChoices: { region: "eu" },
    fields: { token: { project: "ACME_TOKEN" } },
  };

  const push = async (
    definitions: readonly ProjectConnectorDocumentLike[],
  ): Promise<ProjectConnectorEntity[]> => {
    const pushed = definitions.map((definition) =>
      ProjectConnectorEntity.create({
        projectId,
        definition: definition as ProjectConnectorDefinitionDocument,
        pushedByUserId: createUuidV7(),
        now: NOW,
      }),
    );
    await getDb().transaction(
      async (tx) =>
        await projectConnectorRepo.replaceForPush(
          { projectId, pushed, now: NOW },
          tx,
        ),
    );
    return pushed;
  };

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("pc-key-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "ACME_TOKEN", value: TOKEN_VALUE },
          { headers: owner.authHeaders },
        ),
    );
    await push([
      ACME,
      {
        ...ACME,
        id: "acme-local",
        backend: { type: "mcp-local", command: ["acme-mcp"] },
      },
      { ...ACME, id: "acme-gone" },
    ]);
    await push([
      ACME,
      {
        ...ACME,
        id: "acme-local",
        backend: { type: "mcp-local", command: ["acme-mcp"] },
      },
    ]);
  });

  test("a member without settings:write can't connect one", async () => {
    const member = await createProjectSecretsTestUser("pc-key-writer");
    await addWriteMember(apiClient, projectId, owner, member);

    const { error } = await keyConnection().put(tokenBody, {
      headers: { ...member.authHeaders, origin },
    });

    expect(error?.status).toBe(403);
  });

  test("an orphaned or locally run connector, or a bad choice, is refused", async () => {
    const cases = [
      ["acme-gone", tokenBody, "PROJECT_CONNECTOR_ORPHANED"],
      ["acme-local", tokenBody, "MANAGED_CONNECTION_METHOD_INVALID"],
      [
        "acme-incidents",
        { ...tokenBody, optionChoices: { region: "mars" } },
        "MANAGED_CONNECTION_OPTION_INVALID",
      ],
      [
        "acme-incidents",
        { ...tokenBody, method: "oauth" },
        "MANAGED_CONNECTION_METHOD_INVALID",
      ],
      ["nobody", tokenBody, "MANAGED_CONNECTION_PRESET_UNKNOWN"],
    ] as const;
    for (const [connectorId, body, code] of cases) {
      const { error } = await keyConnection(connectorId).put(body, {
        headers: headers(),
      });
      expect({ status: error?.status, value: error?.value }).toMatchObject({
        status: 422,
        value: { code },
      });
    }
  });

  test("connecting copies the resolved URL, headers and fields into a ready connection", async () => {
    const saved = await unwrapAsync(
      keyConnection().put(tokenBody, { headers: headers() }),
    );
    const stored = await projectConnectorRepo.findByConnectorId(
      projectId,
      "acme-incidents",
    );

    expect(saved).toMatchObject({
      name: "acme-incidents",
      label: "Acme Incidents",
      preset: null,
      projectConnectorId: stored?.id,
      resource: "https://eu.acme.example/mcp",
      state: "ready",
      method: "token",
      optionChoices: { region: "eu" },
      fields: tokenBody.fields,
      key: {
        method: "token",
        fields: tokenBody.fields,
        headers: { Authorization: "Bearer {token}" },
      },
    });
    expect(JSON.stringify(saved)).not.toContain(TOKEN_VALUE);
  });

  test("saving again copies the connector's current definition", async () => {
    await push([
      {
        ...ACME,
        backend: {
          ...ACME.backend,
          url: "https://{region}.acme.example/v2/mcp",
        },
        auth: [
          {
            id: "token",
            type: "apiKey",
            label: "API token",
            fields: [{ name: "token", label: "Token", env: "ACME_TOKEN" }],
            headers: { "X-Acme-Token": "{token}", "X-Acme-Region": "{region}" },
          },
        ],
      },
    ]);

    const saved = await unwrapAsync(
      keyConnection().put(tokenBody, { headers: headers() }),
    );
    const stored = await projectConnectorRepo.findByConnectorId(
      projectId,
      "acme-incidents",
    );

    expect(saved).toMatchObject({
      projectConnectorId: stored?.id,
      resource: "https://eu.acme.example/v2/mcp",
      state: "ready",
      key: {
        headers: { "X-Acme-Token": "{token}", "X-Acme-Region": "eu" },
      },
    });
  });
});

type ProjectConnectorDocumentLike = Record<string, unknown>;
