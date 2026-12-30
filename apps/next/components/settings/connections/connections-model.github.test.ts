import { describe, expect, test } from "bun:test";
import {
  buildAllServices,
  buildConnectedRows,
  GITHUB_APP_ALSO,
  rowStatus,
  type ConnectionsInput,
} from "./connections-model";
import {
  connector,
  fixtureId,
  input,
  integration,
  managedConnection,
} from "./connections-model.fixtures";

const service = (data: ConnectionsInput, key: string) => {
  const row = buildAllServices(data).find((entry) => entry.key === key);
  if (!row) throw new Error(`Missing service: ${key}`);
  return row;
};

const app = (
  missingPermissions: { permission: string; level: "read" | "write" }[] = [],
) => {
  const base = integration();
  if (base.kind !== "github_app") throw new Error("Expected App");
  return {
    ...base,
    repoAccess: {
      contents: "write" as const,
      installationSettingsUrl: "https://github.com/settings/installations/123",
      missingPermissions,
    },
  };
};

const appConnector = connector({
  id: "github-app",
  label: "GitHub App",
  auth: [],
  signsIn: true,
  oauthStartable: false,
});

const tokenMethod = {
  id: "token",
  type: "apiKey" as const,
  label: "Token",
  fields: [{ name: "token", label: "Token", env: "GITHUB_TOKEN" }],
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
};

const mcpConnector = connector({
  auth: [...connector().auth, tokenMethod],
});

describe("GitHub App row", () => {
  test("no App: one off GitHub App row with install, and an off GitHub MCP row", () => {
    const data = input({ connectors: [appConnector, mcpConnector] });
    const rows = buildAllServices(data);
    expect(rows.filter((row) => row.key.startsWith("github"))).toHaveLength(2);
    const row = service(data, "github-app");
    expect(row.label).toBe("GitHub App");
    expect(row.capabilities).toHaveLength(1);
    expect(row.capabilities[0]?.state).toBe("off");
    expect(row.capabilities[0]?.summary).toBe("Not installed");
    expect(row.capabilities[0]?.action).toBe("Install the GitHub App");
    expect(row.capabilities[0]?.methods[0]).toEqual({
      type: "popup",
      id: "github_app",
      install: true,
    });
    expect(row.flags).toEqual([]);
    expect(service(data, "github-mcp").capabilities[0]?.state).toBe("off");
    expect(buildConnectedRows(data)).toEqual([]);
  });

  test("App installed: on, with webhook and operation counts and the Also line", () => {
    const installed = app();
    const row = service(
      input({ integrations: [installed], connectors: [appConnector] }),
      "github-app",
    );
    const webhooks = row.capabilities[0];
    expect(webhooks?.state).toBe("on");
    expect(webhooks?.summary).toBe("1 repo");
    expect(webhooks?.githubApp).toMatchObject({
      webhookCount: 6,
      operationCount: 27,
      also: GITHUB_APP_ALSO,
      missingPermissions: [],
      installations: [
        {
          installationId: "123",
          settingsUrl: "https://github.com/settings/installations/123",
          missingPermissions: [],
        },
      ],
    });
    expect(webhooks?.targets).toEqual([
      { type: "integration", integration: installed },
    ]);
    expect(row.accounts).toEqual(["acme (GitHub App)"]);
    expect(row.flags).toEqual([]);
    expect(rowStatus(row)).toBe("on");
  });

  test("App with pending permissions needs approval", () => {
    const row = service(
      input({
        integrations: [app([{ permission: "checks", level: "write" }])],
      }),
      "github-app",
    );
    const webhooks = row.capabilities[0];
    expect(row.flags).toEqual(["needs_approval"]);
    expect(webhooks?.state).toBe("attention");
    expect(webhooks?.summary).toBe("Needs approval");
    expect(webhooks?.action).toBe("Review permissions on GitHub");
    expect(webhooks?.githubApp?.missingPermissions).toEqual([
      { permission: "checks", level: "write" },
    ]);
    expect(rowStatus(row)).toBe("attention");
  });

  test("unapproved contents still wins over pending operation permissions", () => {
    const blocked = {
      ...app([{ permission: "checks", level: "write" }]),
      repoAccess: {
        contents: "none" as const,
        installationSettingsUrl:
          "https://github.com/settings/installations/123",
        missingPermissions: [{ permission: "checks", level: "write" as const }],
      },
    };
    const webhooks = service(input({ integrations: [blocked] }), "github-app")
      .capabilities[0];
    expect(webhooks?.summary).toBe("Repository access not approved");
    expect(webhooks?.action).toBe("Approve repository access on GitHub");
  });

  test("token-only project keeps its token on the App row for issue import", () => {
    const data = input({ integrations: [integration("github_token")] });
    const row = service(data, "github-app");
    expect(row.capabilities[0]?.state).toBe("disabled");
    expect(row.accounts).toEqual(["Personal access token"]);
    expect(
      row.capabilities[0]?.methods.some(
        (method) => method.id === "github_token",
      ),
    ).toBe(true);
    expect(buildConnectedRows(data).map((entry) => entry.key)).toEqual([
      "github-app",
    ]);
  });
});

describe("GitHub App used by", () => {
  const automation = (key: string, event: string, enabled = true) =>
    ({
      key,
      title: `${key} title`,
      enabled,
      latestVersion: { document: { rules: [{ event }] } },
    }) as unknown as ConnectionsInput["automations"][number];

  test("lists enabled GitHub automations and steps mounting the App", () => {
    const usedBy = service(
      input({
        integrations: [app()],
        automations: [
          automation("triage", "integrations.github.issues"),
          automation("off", "integrations.github.issues", false),
          automation("chat", "integrations.slack.app_mention"),
        ],
        steps: [
          { key: "review", name: "Review", connectorIds: ["github-app"] },
          { key: "notes", name: "Notes", connectorIds: ["github-mcp"] },
        ],
      }),
      "github-app",
    ).capabilities[0]?.githubApp?.usedBy;
    expect(usedBy).toEqual({
      automations: [{ key: "triage", title: "triage title" }],
      steps: [{ key: "review", name: "Review" }],
    });
  });

  test("merges installations' pending permissions at the highest level", () => {
    const view = service(
      input({
        integrations: [
          app([{ permission: "checks", level: "read" }]),
          {
            ...app([
              { permission: "checks", level: "write" },
              { permission: "issues", level: "read" },
            ]),
            id: fixtureId(9),
            installationId: "456",
          },
        ],
      }),
      "github-app",
    ).capabilities[0]?.githubApp;
    expect(view?.missingPermissions).toEqual([
      { permission: "checks", level: "write" },
      { permission: "issues", level: "read" },
    ]);
  });
});

describe("GitHub MCP row", () => {
  test.each([
    ["OAuth", null],
    [
      "token",
      {
        method: "token",
        fields: { token: { project: "GITHUB_TOKEN" } },
        headers: { Authorization: "Bearer {token}" },
      },
    ],
  ] as const)(
    "connected by %s: its own row, not merged into the App",
    (_, key) => {
      const connection = managedConnection({
        id: fixtureId(10),
        preset: "github-mcp",
        name: "github-mcp",
        label: "GitHub MCP",
        key,
      });
      const data = input({
        integrations: [app()],
        connectors: [appConnector, mcpConnector],
        mcpConnections: [connection],
      });
      const row = service(data, "github-mcp");
      expect(row.label).toBe("GitHub MCP");
      expect(row.capabilities.map((capability) => capability.key)).toEqual([
        "tools",
      ]);
      expect(row.capabilities[0]?.state).toBe("on");
      expect(row.capabilities[0]?.targets).toEqual([
        { type: "mcp", connection },
      ]);
      expect(row.capabilities[0]?.methods.map((method) => method.id)).toEqual([
        "oauth",
        "token",
      ]);
      expect(row.accounts).toEqual(["Alice", "Acme"]);
      const appRow = service(data, "github-app");
      expect(appRow.capabilities.map((capability) => capability.key)).toEqual([
        "webhooks",
      ]);
      expect(
        buildConnectedRows(data)
          .map((entry) => entry.key)
          .filter((entry) => entry.startsWith("github")),
      ).toEqual(["github-app", "github-mcp"]);
    },
  );
});
