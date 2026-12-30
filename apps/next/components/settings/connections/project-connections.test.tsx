import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { ConnectContext } from "./connection-dialog";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  connector,
  fixtureId,
  integration,
  managedConnection,
  slackInstall,
} from "./connections-model.fixtures";
import type { ProjectConnectionsProps } from "./project-connections";
import type { IntegrationCapabilityDetailsProps } from "./integration-capability";

installDom();
const { cleanup, fireEvent, render } = await import("@testing-library/react");
let query = "";
let writable = true;
const refresh = mock(() => {});
void mock.module("next/navigation", () => ({
  usePathname: () => "/owner/project/settings/connections",
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({
    refresh,
    push: (href: string) => {
      query = href.split("?")[1] ?? "";
    },
    replace: (href: string) => {
      query = href.split("?")[1] ?? "";
    },
  }),
}));
void mock.module("./shallow-url", () => ({
  shallowPush: (href: string) => {
    query = href.split("?")[1] ?? "";
  },
  shallowReplace: (href: string) => {
    query = href.split("?")[1] ?? "";
  },
}));
void mock.module("@/components/project-route-context", () => ({
  useHasProjectPermission: () => writable,
}));
const flow =
  (name: string) =>
  (props: ConnectContext & { connection?: ManagedConnectionContract }) => (
    <div>
      {name}:{props.method.id}:{props.connection?.name ?? "new"}
    </div>
  );
void mock.module("./oauth-connect-step", () => ({
  OAuthConnectStep: flow("install"),
}));
void mock.module("./mcp-oauth-connect-step", () => ({
  McpOAuthConnectStep: flow("mcp"),
}));
void mock.module("./key-connect-step", () => ({ KeyConnectStep: flow("key") }));
void mock.module("./http-oauth-sign-in", () => ({
  HttpOAuthConnectStep: flow("http-oauth"),
  HttpOAuthSignIn: () => <div>http sign-in</div>,
  isOAuthHttpConnection: (connection?: ManagedConnectionContract) =>
    connection?.kind === "http" && !!connection.http?.oauth,
}));
void mock.module("./token-connect-step", () => ({
  TokenConnectStep: flow("token"),
}));
void mock.module("./custom-mcp-connect-step", () => ({
  CustomMcpConnectStep: () => <div>custom headers</div>,
}));
void mock.module("../project-mcp-custom-key-connection", () => ({
  CustomKeyConnectionBody: ({
    connection,
  }: {
    connection?: ManagedConnectionContract;
  }) => <div>edit headers:{connection?.name}</div>,
}));
const integrationDetails = mock(
  ({ canWrite, onDisconnected }: IntegrationCapabilityDetailsProps) => (
    <>
      <div>integration details</div>
      {canWrite ? (
        <button
          onClick={() =>
            onDisconnected?.({
              severity: "warning",
              text: "Slack removal needs attention.",
            })
          }
        >
          Simulate integration removal
        </button>
      ) : null}
    </>
  ),
);
void mock.module("./integration-capability", () => ({
  IntegrationCapabilityDetails: integrationDetails,
}));
void mock.module("../project-mcp-connection-cards", () => ({
  ConnectionStatusCard: ({
    connection,
    removalUrl,
  }: {
    connection: ManagedConnectionContract;
    removalUrl: string | null;
  }) => (
    <div>
      saved status:{connection.state}:{removalUrl}
    </div>
  ),
}));
void mock.module("./mcp-capability", () => ({
  McpCapabilityDetails: () => <div>mcp details</div>,
  McpConnectionActions: ({
    connection,
    onReconnect,
    onChange,
  }: {
    connection: ManagedConnectionContract;
    onReconnect?: (connection: ManagedConnectionContract) => void;
    onChange: (connection: ManagedConnectionContract) => void;
  }) => (
    <>
      <button onClick={() => onReconnect?.(connection)}>
        Reconnect {connection.name}
      </button>
      <button
        onClick={() => {
          onChange({ ...connection, state: "disconnected" });
        }}
      >
        Simulate MCP removal
      </button>
    </>
  ),
}));
const { ProjectConnections } = await import("./project-connections");
const props = (
  overrides: Partial<ProjectConnectionsProps> = {},
): ProjectConnectionsProps => ({
  projectId: fixtureId(2),
  projectGitUrl: "https://github.com/acme/repo",
  integrations: [],
  slackIntegrations: [],
  mcpConnections: [],
  connectors: [connector()],
  automations: [],
  stepGrants: new Map(),
  presets: [],
  githubAppConfigured: true,
  slackConfigured: true,
  ...overrides,
});
beforeEach(() => {
  query = "";
  writable = true;
  integrationDetails.mockClear();
});
afterEach(cleanup);

test.each([
  ["github-app", "webhooks", "github_app", "install:github_app:new"],
  ["slack", "webhooks", "slack", "install:slack:new"],
  ["github-app", "webhooks", "github_token", "token:github_token:new"],
  ["atlassian", "webhooks", "jira", "token:jira:new"],
  ["bitbucket", "webhooks", "bitbucket", "token:bitbucket:new"],
  ["github-mcp", "tools", "oauth", "mcp:oauth:new"],
])(
  "routes %s/%s/%s to its live flow",
  (service, capability, method, expected) => {
    query = `service=${service}&connectionCapability=${capability}&connectionMethod=${method}`;
    const view = render(<ProjectConnections {...props()} />);
    expect(view.getByText(expected)).toBeTruthy();
  },
);

test("catalog API keys route to key editing, not OAuth", () => {
  query = "service=github-mcp&connectionCapability=tools&connectionMethod=token";
  const view = render(
    <ProjectConnections
      {...props({
        connectors: [
          connector({
            auth: [
              {
                id: "token",
                type: "apiKey",
                label: "Token",
                fields: [],
                available: true,
                unavailableReason: null,
                unavailableMessage: null,
              },
            ],
          }),
        ],
      })}
    />,
  );
  expect(view.getByText("key:token:new")).toBeTruthy();
});

test("reconnecting the second account retains its raw target", () => {
  query = "service=github-mcp";
  const data = props({
    mcpConnections: [
      managedConnection({ id: fixtureId(3), preset: "github-mcp", name: "first" }),
      managedConnection({ id: fixtureId(4), preset: "github-mcp", name: "second" }),
    ],
  });
  const view = render(<ProjectConnections {...data} />);
  expect(integrationDetails).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Reconnect second" }));
  view.rerender(<ProjectConnections {...data} />);
  expect(view.getByText("mcp:oauth:second")).toBeTruthy();
});

test("custom header management retains the existing connection", () => {
  const connection = managedConnection({
    name: "custom-headers",
    key: {
      method: "headers",
      fields: { token: { project: "TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    },
  });
  const data = props({ mcpConnections: [connection] });
  query = `service=custom-${connection.id}`;
  const view = render(<ProjectConnections {...data} />);
  fireEvent.click(
    view.getByRole("button", { name: "Change key for custom-headers" }),
  );
  view.rerender(<ProjectConnections {...data} />);
  expect(view.getByText("edit headers:custom-headers")).toBeTruthy();
});

test("read-only viewers see details but no Add, Connect, Reconnect or Disconnect", () => {
  writable = false;
  query = "service=github-mcp&connectionCapability=tools&connectionMethod=oauth";
  const view = render(
    <ProjectConnections
      {...props({
        integrations: [integration()],
        slackIntegrations: [slackInstall()],
        mcpConnections: [managedConnection({ preset: "github-mcp" })],
      })}
    />,
  );
  expect(view.queryByText("integration details")).toBeNull();
  expect(view.getAllByText("mcp details")).toHaveLength(1);
  expect(view.queryByRole("link", { name: "Add connection" })).toBeNull();
  expect(
    view.queryByRole("button", { name: /Connect|Reconnect|Disconnect/u }),
  ).toBeNull();
  expect(view.queryByText("mcp:oauth:new")).toBeNull();
});

test("MCP mutation updates the live model and fresh server props supersede it", () => {
  query = "service=github-mcp";
  const data = props({
    mcpConnections: [managedConnection({ preset: "github-mcp" })],
  });
  const view = render(<ProjectConnections {...data} />);
  fireEvent.click(view.getByRole("button", { name: "Simulate MCP removal" }));
  expect(view.getByText("saved status:disconnected:")).toBeTruthy();
  view.rerender(
    <ProjectConnections
      {...data}
      mcpConnections={[
        managedConnection({ preset: "github-mcp", version: 3, state: "ready" }),
      ]}
    />,
  );
  expect(view.getByText("saved status:ready:")).toBeTruthy();
});

test("integration disconnect notices survive the last integration disappearing on refresh", () => {
  query = "service=github-app";
  const data = props({ integrations: [integration()] });
  const view = render(<ProjectConnections {...data} />);
  fireEvent.click(
    view.getByRole("button", { name: "Simulate integration removal" }),
  );
  view.rerender(<ProjectConnections {...data} integrations={[]} />);
  expect(view.getByText("Slack removal needs attention.")).toBeTruthy();
});
