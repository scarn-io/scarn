import { describe, expect, test } from "bun:test";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { ProjectConnectorDefinitionBody } from "@/connections/project-connector/contracts/project-connector-definition-format";
import { DrizzleManagedConnectionEventRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-event-repo";
import { DrizzleManagedConnectionRepo } from "@/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import { createSecretsTestClient } from "tests/secrets/secret/integration/secret-test-support";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";

type Definition = ProjectConnectorDefinitionBody;

const ACME = v1Fixture.definition as unknown as Definition;
const asDefinition = (json: object) => json as unknown as Definition;
const TOKEN_METHOD = v1Fixture.definition.auth[0];
const OAUTH_METHOD = v1Fixture.definition.auth[1];

const withToken = (method: object): Definition =>
  asDefinition({
    ...ACME,
    auth: [{ ...TOKEN_METHOD, ...method }, OAUTH_METHOD],
  });

/**
 * Approval on change (ADR 0041, plan decision 16): a push that changes what
 * a project connector's connection was approved for moves the connection to
 * `reconnect_required` (`connector_definition_changed`) and lists it; one
 * that changes nothing approved leaves it `ready`; saving the connection
 * again copies the new definition.
 */
describe("project connector approval on change", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  const connectionRepo = new DrizzleManagedConnectionRepo();
  const eventRepo = new DrizzleManagedConnectionEventRepo();

  const tokenBody = {
    method: "token",
    optionChoices: { region: "eu" },
    fields: { token: { project: "ACME_TOKEN" } },
  };

  const push = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    connectors: readonly Definition[],
  ) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors.put(
          { connectors: [...connectors] },
          { headers: owner.authHeaders },
        ),
    );

  const saveKey = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    body: object = tokenBody,
  ) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors({ connectorId: "acme-incidents" })
        ["key-connection"].put(body as typeof tokenBody, {
          headers: { ...owner.authHeaders, origin },
        }),
    );

  const connectedProject = async (label: string) => {
    const owner = await createProjectSecretsTestUser(label);
    const projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "ACME_TOKEN", value: `acme-${crypto.randomUUID()}` },
          { headers: owner.authHeaders },
        ),
    );
    await push(owner, projectId, [ACME]);
    const saved = await saveKey(owner, projectId);
    expect(saved.state).toBe("ready");
    return { owner, projectId, connectionId: saved.id };
  };

  const stateOf = async (projectId: UuidV7, connectionId: UuidV7) => {
    const connection = await connectionRepo.findById(projectId, connectionId);
    return {
      state: connection?.state,
      reasonCode:
        connection && "reasonCode" in connection ? connection.reasonCode : null,
    };
  };

  test("a label, description or health check change leaves the connection ready", async () => {
    const { owner, projectId, connectionId } =
      await connectedProject("pc-approval-label");

    const result = await push(owner, projectId, [
      {
        ...ACME,
        label: "Acme Incidents (new)",
        description: "Something else.",
        healthChecks: [],
      },
    ]);

    expect(result).toMatchObject({
      published: ["acme-incidents"],
      reconnectRequired: [],
    });
    expect(await stateOf(projectId, connectionId)).toEqual({
      state: "ready",
      reasonCode: null,
    });
  });

  const changes: [string, Definition][] = [
    [
      "URL",
      {
        ...ACME,
        backend: {
          ...(ACME.backend as { type: "mcp-remote"; url: string }),
          url: "https://{region}.acme.example/v2/mcp",
        },
      },
    ],
    [
      "header template",
      withToken({ headers: { Authorization: "Token {token}" } }),
    ],
    [
      "field name",
      withToken({
        fields: [{ name: "apiToken", label: "Token", env: "ACME_TOKEN" }],
        headers: { Authorization: "Bearer {apiToken}" },
      }),
    ],
    ["removed method", asDefinition({ ...ACME, auth: [OAUTH_METHOD] })],
  ];

  for (const [what, changed] of changes) {
    test(`a ${what} change moves the connection and the push lists it`, async () => {
      const { owner, projectId, connectionId } = await connectedProject(
        `pc-approval-${what.replace(" ", "-")}`,
      );

      const result = await push(owner, projectId, [changed]);

      expect(result.reconnectRequired).toEqual([
        { connectionId, connectorId: "acme-incidents" },
      ]);
      expect(await stateOf(projectId, connectionId)).toEqual({
        state: "reconnect_required",
        reasonCode: "connector_definition_changed",
      });
      const events = await eventRepo.listByConnection(projectId, connectionId);
      expect(events.at(-1)).toMatchObject({
        type: "reconnect_required",
        reasonCode: "connector_definition_changed",
        actorUserId: owner.userId,
      });
    });
  }

  const definitionChange = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
    connectionId: UuidV7,
  ) =>
    await apiClient.api
      .projects({ projectId })
      ["mcp-connections"]({ connectionId })
      ["definition-change"].get({ headers: owner.authHeaders });

  test("definition-change shows the approved copy beside the current definition's", async () => {
    const { owner, projectId, connectionId } =
      await connectedProject("pc-approval-diff");
    await push(owner, projectId, [
      withToken({
        headers: { Authorization: "Token {token}", "X-Region": "{region}" },
      }),
    ]);

    const { data } = await definitionChange(owner, projectId, connectionId);

    expect(data).toEqual({
      connectionId,
      connectorId: "acme-incidents",
      orphaned: false,
      signIn: "key",
      method: "token",
      changed: true,
      before: {
        url: "https://eu.acme.example/mcp",
        headers: { Authorization: "Bearer {token}" },
        fields: ["token"],
        scopes: null,
        client: null,
      },
      after: {
        url: "https://eu.acme.example/mcp",
        headers: { Authorization: "Token {token}", "X-Region": "eu" },
        fields: ["token"],
        scopes: null,
        client: null,
      },
      afterProblem: null,
    });
  });

  test("definition-change explains a definition that no longer resolves", async () => {
    const { owner, projectId, connectionId } = await connectedProject(
      "pc-approval-diff-removed",
    );
    await push(owner, projectId, [
      asDefinition({ ...ACME, auth: [OAUTH_METHOD] }),
    ]);

    const { data } = await definitionChange(owner, projectId, connectionId);

    expect(data).toMatchObject({ changed: true, after: null });
    expect(data?.afterProblem).toContain('key sign-in method "token"');
  });

  test("an orphaned connector leaves its connection alone", async () => {
    const { owner, projectId, connectionId } =
      await connectedProject("pc-approval-orphan");

    const result = await push(owner, projectId, []);

    expect(result).toMatchObject({
      orphaned: ["acme-incidents"],
      reconnectRequired: [],
    });
    expect((await stateOf(projectId, connectionId)).state).toBe("ready");
  });

  test("saving the key again copies the new definition and restores ready", async () => {
    const { owner, projectId, connectionId } = await connectedProject(
      "pc-approval-restore",
    );
    await push(owner, projectId, [
      {
        ...ACME,
        backend: {
          ...(ACME.backend as { type: "mcp-remote"; url: string }),
          url: "https://{region}.acme.example/v2/mcp",
        },
      },
    ]);

    const saved = await saveKey(owner, projectId);
    const again = await push(owner, projectId, [
      {
        ...ACME,
        label: "Renamed",
        backend: {
          ...(ACME.backend as { type: "mcp-remote"; url: string }),
          url: "https://{region}.acme.example/v2/mcp",
        },
      },
    ]);

    expect(saved).toMatchObject({
      id: connectionId,
      state: "ready",
      resource: "https://eu.acme.example/v2/mcp",
    });
    expect(again.reconnectRequired).toEqual([]);
  });
});
