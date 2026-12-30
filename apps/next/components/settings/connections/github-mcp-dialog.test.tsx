import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  apiState,
  buildConnection,
  buildConnector,
  cleanup,
  DATADOG_TOKEN_METHOD,
  dialog,
  fireEvent,
  OAUTH_METHOD,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections } from "./key-parity-test-support";

setDefaultTimeout(15_000);

const RUNNER = [
  "secrets:read",
  "secrets:write",
  "settings:write",
  "executions:write",
];

const GITHUB_MCP = buildConnector({
  id: "github-mcp",
  label: "GitHub MCP",
  description:
    "Read and manage GitHub repositories, issues, pull requests and Actions.",
  auth: [
    OAUTH_METHOD,
    {
      ...DATADOG_TOKEN_METHOD,
      label: "Personal access token",
      fields: [
        {
          name: "token",
          label: "Personal access token",
          env: "GITHUB_PERSONAL_ACCESS_TOKEN",
        },
      ],
    },
  ],
});

const oauthConnection = () =>
  buildConnection({
    name: "github-mcp",
    label: "GitHub MCP",
    preset: "github-mcp",
    resource: "https://api.githubcopilot.com/mcp/",
    issuerOrigin: "https://github.com",
  });

const tokenConnection = () =>
  buildConnection({
    name: "github-mcp",
    label: "GitHub MCP",
    preset: "github-mcp",
    resource: "https://api.githubcopilot.com/mcp/",
    issuerOrigin: undefined,
    account: null,
    grantedScopes: [],
    reconnectBy: null,
    key: {
      method: "token",
      fields: { token: { project: "GITHUB_PERSONAL_ACCESS_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
    },
  });

const show = (connections: ReturnType<typeof buildConnection>[]) =>
  renderConnections(
    "service=github-mcp",
    { connectors: [GITHUB_MCP], mcpConnections: connections },
    RUNNER,
  );

const settled = (view: ReturnType<typeof show>) =>
  waitFor(() => {
    expect(dialog(view).queryByLabelText("Loading tools")).toBeNull();
    expect(dialog(view).queryByText("Loading connection usage…")).toBeNull();
  });

beforeEach(resetHarness);
afterEach(cleanup);

describe("GitHub MCP dialog", () => {
  test("not connected: offers OAuth sign-in and a personal access token", () => {
    const view = show([]);
    const body = dialog(view);
    expect(body.getByRole("heading", { name: "GitHub MCP" })).toBeTruthy();
    expect(body.getByText("Not connected yet.")).toBeTruthy();
    expect(
      body.getByRole("button", { name: "Connect — Sign in" }),
    ).toBeTruthy();
    expect(
      body.getByRole("button", { name: "Connect — Personal access token" }),
    ).toBeTruthy();
    expect(apiState.usageCalls).toEqual([]);
  });

  test("connected with OAuth: the GitHub account and its scopes", async () => {
    const view = show([oauthConnection()]);
    await settled(view);
    const card = within(
      dialog(view).getByRole("region", { name: "GitHub MCP connection" }),
    );
    expect(
      card.getByText("Connected as Ada Lovelace in Analytical Engines"),
    ).toBeTruthy();
    expect(card.queryByLabelText("Key connection")).toBeNull();
    expect(
      dialog(view).getByRole("button", { name: "Reconnect github-mcp" }),
    ).toBeTruthy();
  });

  test("connected with a token: the method and the secret it reads", async () => {
    const view = show([tokenConnection()]);
    await settled(view);
    const key = within(dialog(view).getByLabelText("Key connection"));
    expect(key.getByText("Signs in with token")).toBeTruthy();
    expect(key.getByText("GITHUB_PERSONAL_ACCESS_TOKEN")).toBeTruthy();
    expect(
      dialog(view).getByRole("button", { name: "Change key for github-mcp" }),
    ).toBeTruthy();
    expect(
      dialog(view).queryByRole("button", { name: "Reconnect github-mcp" }),
    ).toBeNull();
  });

  test("lists the server's tools", async () => {
    apiState.toolsResults = [
      {
        data: {
          tools: [
            {
              name: "create_issue",
              description: "Create an issue.",
              inputSchema: { type: "object" },
            },
            {
              name: "get_file_contents",
              description: "Read a file.",
              inputSchema: { type: "object" },
              readOnlyHint: true,
            },
          ],
          listedAt: "2026-12-01T00:00:00.000Z",
          cached: false,
        },
        error: null,
      },
    ];
    const view = show([oauthConnection()]);
    await waitFor(() => {
      expect(
        dialog(view).getByText("Working — 2 tools available"),
      ).toBeTruthy();
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Show tools" }));
    expect(dialog(view).getByText("create_issue")).toBeTruthy();
    expect(dialog(view).getByText("get_file_contents")).toBeTruthy();
    expect(dialog(view).getAllByText("Read-only")).toHaveLength(1);
  });

  test("used by: the steps that mount the connection", async () => {
    apiState.usageResult = Promise.resolve({
      data: {
        steps: [
          {
            id: "0198f2c4-0000-7000-8000-0000000000c1",
            key: "triage",
            name: "Triage",
            pipelines: [{ id: "p1", name: "Inbox" }],
          },
        ],
        liveRuns: 2,
      },
      error: null,
    });
    const view = show([oauthConnection()]);
    await waitFor(() => {
      expect(
        dialog(view).getByText("Used by 1 steps. 2 running steps."),
      ).toBeTruthy();
    });
    expect(
      dialog(view).getByRole("link", { name: "Triage (triage)" }),
    ).toBeTruthy();
    expect(dialog(view).getByText(/— Inbox/)).toBeTruthy();
    expect(apiState.usageCalls).toHaveLength(1);
  });
});
