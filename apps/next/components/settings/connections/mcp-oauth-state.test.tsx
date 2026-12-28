import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  apiState,
  buildCandidate,
  buildConnection,
  cleanup,
  fireEvent,
  NOTION_CONNECTOR,
  PROJECT_ID,
  render,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import type { ConnectContext } from "./connection-dialog";

const { McpOAuthConnectStep } = await import("./mcp-oauth-connect-step");
const context: ConnectContext = {
  row: {
    key: "notion",
    label: "Notion",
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
    connector: {
      ...NOTION_CONNECTOR,
      options: [
        {
          name: "site",
          label: "Site",
          env: "SITE",
          default: "eu",
          choices: { eu: "Europe" },
        },
      ],
    },
  },
  method: { type: "popup", id: "oauth" },
  onBack: () => {},
  onClose: () => {},
  onConnected: () => {},
};
beforeEach(() => {
  resetHarness();
  window.open = mock(() => null);
  apiState.startResult = {
    data: {
      connectionId: buildConnection().id,
      authorizationUrl: "https://provider.example/sign-in",
    },
    error: null,
  };
});
afterEach(cleanup);

test("preset creation sends the chosen connection name and connector options", async () => {
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  fireEvent.change(view.getByLabelText("Connection name"), {
    target: { value: "my-notion" },
  });
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(view.getByRole("link")).toBeTruthy();
  });
  expect(apiState.calls.find((call) => call.route === "start")?.body).toEqual({
    preset: "notion",
    name: "my-notion",
    choices: { site: "eu" },
  });
});

test("creation snapshots actual existing state instead of falsely succeeding from absent stale targets", async () => {
  apiState.listResult = { data: [buildConnection()], error: null };
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(view.getByRole("link")).toBeTruthy();
  });
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await waitFor(() => {
    expect(apiState.calls.filter((call) => call.route === "list")).toHaveLength(
      2,
    );
  });
  expect(view.queryByText("Connected", { exact: true })).toBeNull();
});

test("Google Workspace connectors warn about prompt injection; others do not", () => {
  const google = render(
    <McpOAuthConnectStep
      {...context}
      row={{ ...context.row, key: "google-docs", label: "Google Docs" }}
      capability={{
        ...context.capability,
        connector: {
          ...NOTION_CONNECTOR,
          id: "google-docs",
          label: "Google Docs",
        },
      }}
      projectId={PROJECT_ID}
    />,
  );
  expect(
    google.getByText(/read and change the Google Docs files.*steer the agent/),
  ).toBeTruthy();
  cleanup();
  const notion = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  expect(notion.queryByText(/steer the agent/)).toBeNull();
});

test("only the returned connection id's new candidate is confirmed", async () => {
  const unrelated = buildConnection({
    id: buildCandidate().id,
    state: "awaiting_confirmation",
    candidate: buildCandidate(),
  });
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(view.getByRole("link")).toBeTruthy();
  });
  apiState.listResult = {
    data: [unrelated, buildConnection({ state: "connecting", account: null })],
    error: null,
  };
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await waitFor(() => {
    expect(apiState.calls.filter((call) => call.route === "list")).toHaveLength(
      2,
    );
  });
  expect(view.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect(view.getByText("Finish signing in in the other tab")).toBeTruthy();
});
