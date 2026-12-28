import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  apiState,
  buildConnection,
  cleanup,
  fireEvent,
  NOTION_CONNECTOR,
  PROJECT_ID,
  refreshes,
  render,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import type { CustomConnectContext, DialogStep } from "./connection-dialog";
import type { Capability } from "./connections-model";

const { ConnectionDialog } = await import("./connection-dialog");
const { connectionHref, readConnectionStep } =
  await import("./connections-list");
const { CustomMcpConnectStep } = await import("./custom-mcp-connect-step");
const { McpCapabilityDetails } = await import("./mcp-capability");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const connected = mock(() => {});
const back = mock(() => {});
const custom = (context: CustomConnectContext) => (
  <CustomMcpConnectStep {...context} projectId={PROJECT_ID} />
);
const shell = (current: DialogStep, canWrite = true) => ({
  services: [],
  current,
  canWrite,
  query: "",
  filter: "all" as const,
  onQueryChange: () => {},
  onFilterChange: () => {},
  onNavigate: back,
  onClose: () => {},
  renderConnect: () => null,
  renderCapabilityDetails: () => null,
  renderCapabilityActions: () => null,
  renderCustomConnection: custom,
});
beforeEach(() => {
  resetHarness();
  connected.mockClear();
  back.mockClear();
});
afterEach(cleanup);

test("picker launcher opens one custom dialog step, and Back preserves URL filters", () => {
  const view = render(<ConnectionDialog {...shell({ step: "pick" })} />);
  expect(view.queryByLabelText("MCP URL")).toBeNull();
  fireEvent.click(
    view.getByRole("button", { name: "Add a custom connection" }),
  );
  expect(back).toHaveBeenLastCalledWith({ step: "custom" });
  view.rerender(<ConnectionDialog {...shell({ step: "custom" })} />);
  fireEvent.click(view.getByRole("button", { name: "Headers" }));
  expect(view.getAllByRole("dialog")).toHaveLength(1);
  expect(view.getByLabelText("MCP URL")).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: "Back" }));
  fireEvent.click(view.getByRole("button", { name: "Back" }));
  expect(back).toHaveBeenLastCalledWith({ step: "pick" });
  const params = new URLSearchParams(
    "connectionSearch=acme&connectionFilter=tools&keep=1",
  );
  const href = connectionHref("/settings/connections", params, {
    step: "custom",
  });
  const next = new URL(href, "https://scarn.example").searchParams;
  expect(readConnectionStep(next)).toEqual({ step: "custom" });
  expect(next.get("connectionSearch")).toBe("acme");
  expect(next.get("connectionFilter")).toBe("tools");
  expect(next.get("keep")).toBe("1");
});

test("read-only custom deep links cannot render the custom setup slot", () => {
  const view = render(
    <ConnectionDialog {...shell({ step: "custom" }, false)} />,
  );
  expect(view.queryByRole("button", { name: "Headers" })).toBeNull();
});

test("custom OAuth is honestly CLI-only and does not start a fake browser flow", () => {
  const view = render(
    <CustomMcpConnectStep
      projectId={PROJECT_ID}
      onBack={back}
      onClose={back}
      onConnected={connected}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "OAuth" }));
  expect(
    view.getByText(/must currently be connected from the Scarn CLI/),
  ).toBeTruthy();
  expect(apiState.calls).toEqual([]);
});

test("custom headers save through the existing secret helper and refresh the list", async () => {
  apiState.createSecretResults = [{ data: { name: "TOKEN" }, error: null }];
  apiState.saveCustomKeyResult = { data: buildConnection(), error: null };
  const view = render(
    <CustomMcpConnectStep
      projectId={PROJECT_ID}
      onBack={back}
      onClose={back}
      onConnected={connected}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Headers" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
  const change = (label: string, value: string) =>
    fireEvent.change(view.getByLabelText(label), { target: { value } });
  change("Name", "acme");
  change("MCP URL", "https://mcp.example.com/mcp");
  change("token value", "private-token");
  fireEvent.click(view.getByRole("button", { name: "Save connection" }));
  await waitFor(() => {
    expect(connected).toHaveBeenCalledTimes(1);
  });
  expect(apiState.calls.find((call) => call.route === "saveCustomKey")).toEqual(
    {
      route: "saveCustomKey",
      name: "acme",
      body: {
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: "Bearer {token}" },
        fields: { token: { project: "TOKEN" } },
      },
    },
  );
  expect(refreshes).toHaveLength(1);
});

test("custom headers reject credentials and non-HTTPS URLs before writing secrets", async () => {
  const view = render(
    <CustomMcpConnectStep
      projectId={PROJECT_ID}
      onBack={back}
      onClose={back}
      onConnected={connected}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Headers" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
  fireEvent.change(view.getByLabelText("Name"), { target: { value: "acme" } });
  fireEvent.change(view.getByLabelText("token value"), {
    target: { value: "secret" },
  });
  for (const url of [
    "https://user:password@mcp.example.com/mcp",
    "javascript:alert(1)",
    "ftp://mcp.example.com/mcp",
    "http://mcp.example.com/mcp",
  ]) {
    fireEvent.change(view.getByLabelText("MCP URL"), {
      target: { value: url },
    });
    expect(
      view
        .getByRole("button", { name: "Save connection" })
        .hasAttribute("disabled"),
    ).toBe(true);
  }
  expect(apiState.calls.every((call) => call.route === "secrets")).toBe(true);
});

const capability = (): Capability => ({
  key: "tools",
  purpose: "",
  methods: [],
  state: "on",
  summary: "",
  signsInWith: "",
  details: [],
  action: null,
  targets: [{ type: "mcp", connection: buildConnection() }],
  connector: { ...NOTION_CONNECTOR, machineOverrides: 2 },
});

const renderDetails = (canListTools = false) => {
  const cap = capability();
  return render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={[]}
    >
      <McpCapabilityDetails
        projectId={PROJECT_ID}
        row={{
          key: "notion",
          label: "Notion",
          accounts: [],
          capabilities: [cap],
          source: "catalog",
          flags: [],
        }}
        capability={cap}
        canListTools={canListTools}
      />
    </ProjectRouteProvider>,
  );
};

test("read-only details show usage and accurate machine overrides without mutation actions", async () => {
  apiState.usageResult = Promise.resolve({
    data: { steps: [], liveRuns: 3 },
    error: null,
  });
  const view = renderDetails();
  await waitFor(() => {
    expect(view.getByText("Used by 0 steps. 3 running steps.")).toBeTruthy();
  });
  expect(view.getByText("2 machines use their own key")).toBeTruthy();
  expect(view.queryByText(/will fail/)).toBeNull();
  expect(
    view.queryByRole("button", { name: /Connect|Disconnect|Confirm/ }),
  ).toBeNull();
  expect(apiState.calls.filter((call) => call.route === "tools")).toEqual([]);
});

test("tools remain permission gated and reuse the real tool listing", async () => {
  apiState.toolsResults = [
    {
      data: {
        tools: [{ name: "search", description: "Search pages" }],
        cached: false,
      },
      error: null,
    },
  ];
  const view = renderDetails(true);
  await waitFor(() => {
    expect(view.getByText("Working — 1 tool available")).toBeTruthy();
  });
  fireEvent.click(view.getByRole("button", { name: /Show/ }));
  expect(view.getByText("search")).toBeTruthy();
});

test("usage failures do not claim that nothing uses the connection and can retry", async () => {
  apiState.usageResult = Promise.resolve({
    data: null,
    error: { status: 500 },
  });
  const view = renderDetails();
  await waitFor(() => {
    expect(view.getByText(/The impact is unknown/)).toBeTruthy();
  });
  expect(view.queryByText(/Used by 0 steps/)).toBeNull();
  apiState.usageResult = Promise.resolve({
    data: { steps: [], liveRuns: 0 },
    error: null,
  });
  fireEvent.click(view.getByRole("button", { name: "Retry usage" }));
  await waitFor(() => {
    expect(view.getByText("Used by 0 steps. 0 running steps.")).toBeTruthy();
  });
  expect(apiState.usageCalls).toHaveLength(2);
});
