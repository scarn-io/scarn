import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  CONNECTION_ID,
  apiState,
  buildConnection,
  cleanup,
  fireEvent,
  problem,
  NOTION_CONNECTOR,
  refreshes,
  resetHarness,
  waitFor,
} from "./project-mcp-connections-panel-test-support";
import { renderConnections } from "./connections/key-parity-test-support";

setDefaultTimeout(15_000);

const RUNNER = [
  "secrets:read",
  "secrets:write",
  "settings:write",
  "executions:write",
];

const renderConnection = (
  connection: ReturnType<typeof buildConnection>,
  { permissions = RUNNER }: { permissions?: string[] } = {},
) =>
  renderConnections(
    "service=notion",
    { mcpConnections: [connection], connectors: [NOTION_CONNECTOR] },
    permissions,
  );

const TOOLS = {
  data: {
    tools: [
      {
        name: "notion-search",
        description: "Search the workspace.",
        inputSchema: { type: "object" },
        readOnlyHint: true,
      },
      {
        name: "notion-create-pages",
        description: "Create pages.",
        inputSchema: { type: "object" },
        outputSchema: {
          type: "object",
          properties: { pageIds: { type: "array" } },
        },
      },
    ],
    listedAt: "2026-11-18T00:00:00.000Z",
    cached: false,
  },
  error: null,
};

const toolCalls = () =>
  apiState.calls.filter((call) => call.route === "tools").length;

describe("ProjectMcpConnectionTools", () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    cleanup();
  });

  test("shows the tool count, expandable to names, descriptions, read-only and structured-output badges", async () => {
    apiState.toolsResults = [TOOLS];
    const view = renderConnection(buildConnection());

    await waitFor(() => {
      expect(view.getByText("Working — 2 tools available")).toBeTruthy();
    });
    expect(view.queryByText("notion-search")).toBeNull();
    expect(apiState.calls).toContainEqual({
      route: "tools",
      connectionId: CONNECTION_ID,
    });

    fireEvent.click(view.getByRole("button", { name: "Show tools" }));

    expect(view.getByText("notion-search")).toBeTruthy();
    expect(view.getByText("Search the workspace.")).toBeTruthy();
    expect(view.getByText("notion-create-pages")).toBeTruthy();
    expect(view.getAllByText("Read-only")).toHaveLength(1);
    expect(view.getAllByText("Structured output")).toHaveLength(1);
  });

  test("members without executions:write see the card without the tool list", () => {
    apiState.toolsResults = [TOOLS];
    const view = renderConnection(buildConnection(), {
      permissions: ["secrets:read", "secrets:write"],
    });

    expect(
      view.getByText("Connected as Ada Lovelace in Analytical Engines"),
    ).toBeTruthy();
    expect(view.queryByText(/tools available/)).toBeNull();
    expect(toolCalls()).toBe(0);
  });

  test("doesn't list tools when reconnect is required", () => {
    apiState.toolsResults = [TOOLS];
    const view = renderConnection(
      buildConnection({
        state: "reconnect_required",
        reasonCode: "refresh_failed",
      }),
      { permissions: RUNNER },
    );

    expect(
      view.getAllByText(
        "Notion stopped accepting this connection. Reconnect to keep using it.",
      ),
    ).toBeTruthy();
    expect(view.getByRole("button", { name: "Reconnect notion" })).toBeTruthy();
    expect(toolCalls()).toBe(0);
  });

  test("an unreachable provider shows our message and retries on request", async () => {
    apiState.toolsResults = [
      {
        data: null,
        error: problem(
          502,
          "MANAGED_CONNECTION_PROVIDER_UNAVAILABLE",
          "upstream said <html>secret</html>",
        ),
      },
      TOOLS,
    ];
    const view = renderConnection(buildConnection());

    await waitFor(() => {
      expect(
        view.getByText("Couldn't reach Notion to list tools. Try again."),
      ).toBeTruthy();
    });
    expect(view.queryByText(/secret/)).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(view.getByText("Working — 2 tools available")).toBeTruthy();
    });
    expect(toolCalls()).toBe(2);
  });

  test("a busy refresh is retried once after Retry-After", async () => {
    const busy = {
      data: null,
      error: problem(503, "MANAGED_CONNECTION_REFRESH_BUSY", "busy"),
      response: new Response(null, {
        status: 503,
        headers: { "Retry-After": "0" },
      }),
    };
    apiState.toolsResults = [busy, TOOLS];
    const view = renderConnection(buildConnection());

    await waitFor(() => {
      expect(view.getByText("Working — 2 tools available")).toBeTruthy();
    });
    expect(toolCalls()).toBe(2);
  });

  test("still busy after one retry shows the retry message", async () => {
    apiState.toolsResults = [
      {
        data: null,
        error: problem(503, "MANAGED_CONNECTION_REFRESH_BUSY", "busy"),
        response: new Response(null, {
          status: 503,
          headers: { "Retry-After": "0" },
        }),
      },
    ];
    const view = renderConnection(buildConnection());

    await waitFor(() => {
      expect(
        view.getByText("Couldn't reach Notion to list tools. Try again."),
      ).toBeTruthy();
    });
    expect(toolCalls()).toBe(2);
  });

  test("a not-ready connection refreshes server props and shows the reconnect UI", async () => {
    apiState.toolsResults = [
      {
        data: null,
        error: problem(409, "MANAGED_CONNECTION_NOT_READY", "not ready"),
      },
    ];
    const view = renderConnection(buildConnection());
    await waitFor(() => {
      expect(refreshes.length).toBeGreaterThan(0);
    });
    view.navigate({
      mcpConnections: [
        buildConnection({
          state: "reconnect_required",
          reasonCode: "refresh_failed",
        }),
      ],
    });

    await waitFor(() => {
      expect(view.getAllByText("Reconnect required").length).toBeGreaterThan(0);
    });
    expect(view.getByRole("button", { name: "Reconnect notion" })).toBeTruthy();
    expect(view.queryByText(/list tools/)).toBeNull();
  });
});
