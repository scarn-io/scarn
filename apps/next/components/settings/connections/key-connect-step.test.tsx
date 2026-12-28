import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  apiState,
  DATADOG_CONNECTOR,
  cleanup,
  fireEvent,
  refreshes,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import type { ConnectContext } from "./connection-dialog";

const { render } = await import("@testing-library/react");
const { KeyConnectStep, CustomKeyConnectStep } =
  await import("./key-connect-step");
const onConnected = mock(() => undefined);
const context = (): ConnectContext => ({
  row: {
    key: "datadog",
    label: "Datadog",
    accounts: [],
    capabilities: [],
    source: "catalog",
    flags: [],
  },
  capability: {
    key: "tools",
    purpose: "",
    methods: [],
    state: "off",
    summary: "",
    signsInWith: "",
    details: [],
    action: null,
    targets: [],
    connector: DATADOG_CONNECTOR,
  },
  method: { id: "token", type: "apiKey", label: "Token", fields: [] },
  onClose: () => undefined,
  onBack: () => undefined,
  onConnected,
});

beforeEach(() => {
  resetHarness();
  onConnected.mockClear();
});
afterEach(cleanup);

test("catalog key body saves references and refreshes without another dialog", async () => {
  apiState.secretsResult = { data: [{ name: "TOKEN" }], error: null };
  apiState.saveKeyResult = { data: {}, error: null };
  const view = render(<KeyConnectStep {...context()} projectId="project" />);
  await waitFor(() => {
    expect(apiState.calls.length).toBeGreaterThan(0);
  });
  fireEvent.click(view.getByLabelText("Use a project secret"));
  fireEvent.click(view.getByRole("button", { name: "Save connection" }));
  await waitFor(() => {
    expect(onConnected).toHaveBeenCalledTimes(1);
  });
  expect(apiState.calls.find((call) => call.route === "saveKey")).toEqual({
    route: "saveKey",
    connectorId: "datadog",
    body: {
      method: "token",
      optionChoices: { site: "datadoghq.com" },
      fields: { token: { project: "TOKEN" } },
    },
  });
  expect(refreshes).toHaveLength(1);
  expect(view.queryByRole("dialog")).toBeNull();
  expect(view.container.querySelector("form")).toBeNull();
});

test("unknown catalog method cannot save or load secrets", () => {
  const ctx = context();
  const view = render(
    <KeyConnectStep
      {...ctx}
      method={{ ...ctx.method, id: "missing" }}
      projectId="project"
    />,
  );
  expect(
    view
      .getByRole("button", { name: "Save connection" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(apiState.calls).toEqual([]);
});

test("custom headers body does not mount a second dialog", async () => {
  const view = render(
    <CustomKeyConnectStep
      projectId="project"
      onClose={() => undefined}
      onConnected={onConnected}
    />,
  );
  expect(view.getByLabelText("MCP URL")).toBeTruthy();
  expect(view.queryByRole("dialog")).toBeNull();
  expect(view.container.querySelector("form")).toBeNull();
  await waitFor(() => {
    expect(apiState.calls.length).toBeGreaterThan(0);
  });
});

test("custom URL validation stops secret writes before saving", async () => {
  const view = render(
    <CustomKeyConnectStep
      projectId="project"
      onClose={() => undefined}
      onConnected={onConnected}
    />,
  );
  await waitFor(() => {
    expect(apiState.calls.length).toBeGreaterThan(0);
  });
  for (const [label, value] of [
    ["Name", "custom"],
    ["MCP URL", "https://mcp.example.com/mcp?token=not-allowed"],
    ["token value", "private-value"],
  ] as const) {
    fireEvent.change(view.getByLabelText(label), { target: { value } });
  }
  expect(
    view
      .getByRole("button", { name: "Save connection" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(apiState.calls.filter((call) => call.route !== "secrets")).toEqual([]);
  fireEvent.change(view.getByLabelText("MCP URL"), {
    target: { value: "https://mcp.example.com/mcp" },
  });
  expect(
    view
      .getByRole("button", { name: "Save connection" })
      .hasAttribute("disabled"),
  ).toBe(false);
});
