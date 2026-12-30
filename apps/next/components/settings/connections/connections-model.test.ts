import { describe, expect, test } from "bun:test";
import { STATE_LABELS } from "../project-mcp-connection-messages";
import {
  buildAllServices,
  buildConnectedRows,
  isConnectedRow,
  rowStatus,
  type ConnectionsInput,
} from "./connections-model";
import {
  connector,
  fixtureId,
  input,
  integration,
  managedConnection,
  slackInstall,
} from "./connections-model.fixtures";

const service = (data: ConnectionsInput, key = "github-app") => {
  const row = buildAllServices(data).find((entry) => entry.key === key);
  if (!row) throw new Error(`Missing service: ${key}`);
  return row;
};

describe("GitHub service", () => {
  test("App only supplies webhooks and keeps its management target", () => {
    const app = integration();
    const row = service(input({ integrations: [app] }));
    expect(row.capabilities[0]?.state).toBe("on");
    expect(row.capabilities[0]?.summary).toBe("1 repo");
    expect(row.capabilities[0]?.targets).toEqual([
      { type: "integration", integration: app },
    ]);
    expect(row.accounts).toEqual(["acme (GitHub App)"]);
  });

  test("token only disables webhooks despite usable imported repositories", () => {
    const row = service(input({ integrations: [integration("github_token")] }));
    const capability = row.capabilities[0];
    expect(capability?.state).toBe("disabled");
    expect(capability?.disabledReason).toContain("won't start");
    expect(capability?.action).toBe("Install the GitHub App");
    expect(
      capability?.methods.find((method) => method.type === "apiKey"),
    ).toHaveProperty("warning");
    expect(isConnectedRow(row)).toBe(true);
    expect(rowStatus(row)).toBe("attention");
  });

  test("App and token share one service with both disconnect targets", () => {
    const data = input({
      integrations: [
        integration(),
        { ...integration("github_token"), id: fixtureId(4) },
      ],
    });
    const rows = buildConnectedRows(data);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.capabilities[0]?.state).toBe("on");
    expect(rows[0]?.capabilities[0]?.targets).toHaveLength(2);
  });

  test("an unapproved App is not hidden by another App with write access", () => {
    const app = integration();
    if (app.kind !== "github_app") throw new Error("Expected App");
    const blocked = {
      ...app,
      id: fixtureId(5),
      installationId: "456",
      repoAccess: {
        contents: "none" as const,
        installationSettingsUrl:
          "https://github.com/settings/installations/456",
        missingPermissions: [],
      },
    };
    const row = service(input({ integrations: [app, blocked] }));
    expect(row.capabilities[0]?.state).toBe("attention");
    expect(row.capabilities[0]?.action).toBe(
      "Approve repository access on GitHub",
    );
    expect(row.capabilities[0]?.targets).toHaveLength(2);
  });

  test("no server App means no install method or install action", () => {
    for (const integrations of [[], [integration("github_token")]]) {
      const capability = service(
        input({ integrations, githubAppConfigured: false }),
      ).capabilities[0];
      expect(
        capability?.methods.some((method) => method.type === "popup"),
      ).toBe(false);
      expect(capability?.action).toBeNull();
    }
  });

  test("paused/error imports are not presented as healthy", () => {
    const row = service(
      input({
        integrations: [
          { ...integration(), status: "error", lastError: "Revoked" },
        ],
      }),
    );
    expect(row.capabilities[0]?.state).toBe("attention");
    expect(row.capabilities[0]?.details).toContain("Revoked");
  });
});

describe("Slack and import-only services", () => {
  test("unfinished secondary Slack setup wins over a ready workspace", () => {
    const ready = slackInstall();
    const unfinished = {
      ...ready,
      id: fixtureId(6),
      teamName: "Other",
      status: "error" as const,
    };
    const row = service(
      input({
        slackIntegrations: [ready, unfinished],
        connectors: [connector({ id: "slack" })],
      }),
      "slack",
    );
    expect(row.capabilities[0]?.state).toBe("attention");
    expect(row.capabilities[0]?.targets).toHaveLength(2);
    expect(row.accounts).toEqual(["Acme", "Other"]);
    expect(row.capabilities.map((capability) => capability.key)).toEqual([
      "webhooks",
      "tools",
    ]);
  });

  test.each(["jira", "bitbucket"] as const)(
    "%s imports disable webhooks with warnings and errors",
    (kind) => {
      const row = service(
        input({ integrations: [integration(kind)] }),
        kind === "jira" ? "atlassian" : kind,
      );
      const capability = row.capabilities[0];
      expect(capability?.state).toBe("disabled");
      expect(capability?.disabledReason).toContain("imported on a schedule");
      expect(capability?.methods[0]).toHaveProperty("warning");
      expect(isConnectedRow(row)).toBe(true);
    },
  );

  test("Jira imports and Atlassian tools share one row; Bitbucket stays imports only", () => {
    const rows = buildAllServices(
      input({
        integrations: [integration("jira")],
        connectors: [
          connector({ id: "atlassian" }),
          connector({ id: "bitbucket" }),
        ],
      }),
    );
    expect(
      rows.find((row) => row.key === "atlassian")?.capabilities,
    ).toHaveLength(2);
    expect(
      rows.find((row) => row.key === "bitbucket")?.capabilities,
    ).toHaveLength(1);
  });
});

describe("MCP tools", () => {
  for (const state of Object.keys(
    STATE_LABELS,
  ) as (keyof typeof STATE_LABELS)[]) {
    test(`custom connection in ${state}`, () => {
      const connection = managedConnection({ state });
      const row = service(
        input({ mcpConnections: [connection] }),
        `custom-${connection.id}`,
      );
      const expected =
        state === "disconnected"
          ? "off"
          : state === "ready"
            ? "on"
            : "attention";
      expect(row.capabilities[0]?.state).toBe(expected);
      expect(row.capabilities[0]?.summary).toBe(STATE_LABELS[state]);
      expect(row.capabilities[0]?.targets).toEqual([
        { type: "mcp", connection },
      ]);
      expect(isConnectedRow(row)).toBe(state !== "disconnected");
    });
  }

  test("multiple preset accounts retain attention, candidates and every target", () => {
    const ready = managedConnection({ preset: "github-mcp" });
    const pending = managedConnection({
      id: fixtureId(7),
      preset: "github-mcp",
      state: "ready_with_pending_reconnect",
      candidate: {
        id: fixtureId(8),
        account: {
          userName: "Bob",
          workspaceName: "Other",
          identityVerified: true,
        },
        grantedScopes: [],
        missingScopes: [],
        fingerprint: "fingerprint",
        expiresAt: "2026-12-17T00:10:00Z",
        sameIdentityAsActive: false,
      },
    });
    const row = service(
      input({ connectors: [connector()], mcpConnections: [ready, pending] }),
      "github-mcp",
    );
    const tools = row.capabilities.find(
      (capability) => capability.key === "tools",
    );
    expect(tools?.state).toBe("attention");
    expect(tools?.targets).toHaveLength(2);
    expect(row.accounts).toContain("Bob");
    expect(rowStatus(row)).toBe("attention");
  });

  test("connector fallback preserves a missing detailed connection and real method ids", () => {
    const catalog = connector({
      id: "other",
      connection: {
        id: fixtureId(9),
        name: "other",
        state: "awaiting_confirmation",
        reasonCode: null,
        method: "keys",
        optionChoices: {},
        fields: {},
      },
      auth: [
        {
          id: "keys",
          type: "apiKey",
          label: "Keys",
          fields: [
            { name: "accessKey", label: "Access key", env: "ACCESS_KEY" },
          ],
          available: true,
          unavailableReason: null,
          unavailableMessage: null,
        },
      ],
    });
    const tools = service(input({ connectors: [catalog] }), "other")
      .capabilities[0];
    if (!catalog.connection) throw new Error("Expected connector connection");
    expect(tools?.state).toBe("attention");
    expect(tools?.targets).toEqual([
      { type: "connector", connection: catalog.connection },
    ]);
    expect(tools?.methods[0]).toMatchObject({
      id: "keys",
      fields: catalog.auth[0]?.fields,
    });
  });

  test("unavailable OAuth offers no sign-in action; custom supplied clients stay CLI-only", () => {
    const catalog = connector({
      id: "other",
      auth: [
        {
          id: "oauth",
          type: "oauth",
          label: null,
          fields: [],
          available: false,
          unavailableReason: "oauth_not_configured",
          unavailableMessage: "Ask an admin",
        },
      ],
    });
    expect(
      service(input({ connectors: [catalog] }), "other").capabilities[0]
        ?.action,
    ).toBeNull();
    const custom = managedConnection({
      state: "reconnect_required",
      suppliedClient: {
        clientId: "client",
        redirectUri: "http://localhost:1234",
      },
    });
    const capability = service(
      input({ mcpConnections: [custom] }),
      `custom-${custom.id}`,
    ).capabilities[0];
    expect(capability?.methods).toEqual([]);
    expect(capability?.action).toBe("Reconnect from the CLI");
  });

  test("catalog includes off services without putting them in the connected list", () => {
    const data = input({
      connectors: [connector({ id: "other" })],
      mcpConnections: [managedConnection({ state: "disconnected" })],
    });
    expect(buildAllServices(data).map((row) => row.key)).toEqual([
      "github-app",
      "slack",
      "atlassian",
      "bitbucket",
      "other",
      `custom-${fixtureId(3)}`,
    ]);
    expect(buildConnectedRows(data)).toEqual([]);
  });
});
