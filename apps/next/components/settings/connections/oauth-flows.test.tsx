import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  apiState,
  buildCandidate,
  buildConnection,
  cleanup,
  fireEvent,
  NOTION_CONNECTOR,
  PROJECT_ID,
  refreshes,
  render as baseRender,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import type { Capability, ServiceRow } from "./connection-types";
import type { ReactElement } from "react";

const { McpOAuthConnectStep } = await import("./mcp-oauth-connect-step");
const { McpCapabilityDetails, McpConnectionActions } =
  await import("./mcp-capability");
const { mcpSignInStatus } = await import("./mcp-connection-client");
const { useNewTabSignIn } = await import("./use-new-tab-sign-in");
const { SignInFeedback } = await import("./oauth-connect-step");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const render = (element: ReactElement) =>
  baseRender(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={["secrets:write"]}
    >
      {element}
    </ProjectRouteProvider>,
  );

const URL = "https://provider.example/authorize";
const capability: Capability = {
  key: "tools",
  purpose: "Tools",
  methods: [{ type: "popup", id: "oauth" }],
  state: "off",
  summary: "Not connected",
  signsInWith: "Notion",
  details: [],
  action: "Connect",
  targets: [],
  connector: NOTION_CONNECTOR,
};
const row: ServiceRow = {
  key: "notion",
  label: "Notion",
  accounts: [],
  capabilities: [capability],
  source: "catalog",
  flags: [],
};
const context = {
  row,
  capability,
  method: { type: "popup" as const, id: "oauth" },
  onBack: () => undefined,
  onClose: () => undefined,
  onConnected: () => undefined,
};
let tab: {
  opener: unknown;
  closed: boolean;
  location: { href: string };
  close: () => void;
};
let opens: string[];

beforeEach(() => {
  resetHarness();
  opens = [];
  tab = {
    opener: {},
    closed: false,
    location: { href: "about:blank" },
    close: mock(() => {}),
  };
  window.open = mock((url, target, features) => {
    expect(target).toBe("_blank");
    expect(features).toBeUndefined();
    opens.push(String(url));
    return tab as unknown as Window;
  });
  apiState.startResult = {
    data: { connectionId: buildConnection().id, authorizationUrl: URL },
    error: null,
  };
});
afterEach(cleanup);

test("MCP opens its blank tab before any API work, then navigates only that tab", async () => {
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  expect(opens).toEqual([]);
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  expect(opens).toEqual([""]);
  expect(tab.opener).toBeNull();
  await waitFor(() => {
    expect(tab.location.href).toBe(URL);
  });
  expect(apiState.calls.find((call) => call.route === "start")?.body).toEqual({
    preset: "notion",
    name: "notion",
    choices: {},
  });
  expect(view.getByText("Finish signing in in the other tab")).toBeTruthy();
});

test("blocked tab gives a safe link; Check again reloads actual state and reveals Confirm", async () => {
  window.open = mock(() => null);
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(view.getByRole("link").getAttribute("href")).toBe(URL);
  });
  expect(view.getByRole("link").getAttribute("rel")).toBe(
    "noopener noreferrer",
  );
  apiState.listResult = {
    data: [
      buildConnection({
        state: "awaiting_confirmation",
        account: null,
        candidate: buildCandidate(),
      }),
    ],
    error: null,
  };
  fireEvent.click(view.getByRole("button", { name: "Check again" }));
  await waitFor(() => {
    expect(view.getByRole("button", { name: "Confirm" })).toBeTruthy();
  });
});

test("start error closes only own blank, and Try again opens a fresh tab", async () => {
  apiState.startResult = { data: null, error: { status: 500, value: {} } };
  const view = render(
    <McpOAuthConnectStep {...context} projectId={PROJECT_ID} />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(view.getByText("Couldn't connect")).toBeTruthy();
  });
  expect(tab.close).toHaveBeenCalledTimes(1);
  apiState.startResult = {
    data: { connectionId: buildConnection().id, authorizationUrl: URL },
    error: null,
  };
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() => {
    expect(tab.location.href).toBe(URL);
  });
  expect(opens).toHaveLength(2);
});

test("focus rechecks fresh MCP state without mistaking the existing healthy grant for success", async () => {
  const connection = buildConnection({ preset: null });
  apiState.listResult = { data: [connection], error: null };
  apiState.reconnectResult = apiState.startResult;
  const view = render(
    <McpOAuthConnectStep
      {...context}
      projectId={PROJECT_ID}
      connection={connection}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(tab.location.href).toBe(URL);
  });
  apiState.calls.length = 0;
  fireEvent(window, new window.Event("focus"));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "list")).toBe(true);
  });
  expect(view.queryByText("Connected", { exact: true })).toBeNull();
  expect(
    mcpSignInStatus(
      { ...connection, version: connection.version + 3 },
      connection,
    ),
  ).toBe("waiting");
});

test.each([404, 409])(
  "Confirm echoes raw fingerprint/version; stale %i fetches replacement before retry",
  async (status) => {
    const connection = buildConnection({
      candidate: buildCandidate(),
      state: "awaiting_confirmation",
      account: null,
    });
    const replacement = {
      ...connection,
      version: 9,
      candidate: buildCandidate({ fingerprint: "fresh" }),
    };
    apiState.confirmResult = {
      data: null,
      error: { status, value: { status, detail: "Changed" } },
    };
    apiState.listResult = { data: [replacement], error: null };
    const changed = mock(() => {});
    const view = render(
      <McpConnectionActions
        projectId={PROJECT_ID}
        connection={connection}
        onChange={changed}
        confirmOnly
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(changed).toHaveBeenCalledWith(replacement);
    });
    expect(apiState.calls[0]?.body).toEqual({
      candidateId: buildCandidate().id,
      fingerprint: "fp-123",
      expectedVersion: 4,
    });
    apiState.confirmResult = {
      data: { ...replacement, candidate: null, state: "ready" },
      error: null,
    };
    await waitFor(() => {
      expect(
        view.getByRole("button", { name: "Confirm" }).hasAttribute("disabled"),
      ).toBe(false);
    });
    fireEvent.click(view.getByRole("button", { name: "Confirm" }));
    await waitFor(() => {
      expect(view.getByText("Connected", { exact: true })).toBeTruthy();
    });
    expect(
      apiState.calls.filter((call) => call.route === "confirm")[1]?.body,
    ).toEqual({
      candidateId: buildCandidate().id,
      fingerprint: "fresh",
      expectedVersion: 9,
    });
  },
);

test("cancel pending reconnect keeps old account and never calls disconnect", async () => {
  const connection = buildConnection({
    state: "ready_with_pending_reconnect",
    candidate: buildCandidate(),
  });
  apiState.cancelResult = {
    data: { ...connection, candidate: null, state: "ready" },
    error: null,
  };
  const view = render(
    <McpConnectionActions
      projectId={PROJECT_ID}
      connection={connection}
      onChange={() => {}}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(
      view.getByText("Cancelled. The current connection keeps working."),
    ).toBeTruthy();
  });
  expect(apiState.calls.some((call) => call.route === "delete")).toBe(false);
});

test("disconnect requires confirmation and explains provider revocation with removal link", async () => {
  const connection = buildConnection();
  apiState.deleteResult = {
    data: {
      connection: { ...connection, state: "disconnected", account: null },
      revocation: "unconfirmed",
      providerRemovalUrl: "https://provider.example/remove",
    },
    error: null,
  };
  const view = render(
    <McpConnectionActions
      projectId={PROJECT_ID}
      connection={connection}
      onChange={() => {}}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Disconnect notion" }));
  expect(apiState.calls.some((call) => call.route === "delete")).toBe(false);
  fireEvent.click(view.getByRole("button", { name: "Disconnect now" }));
  await waitFor(() => {
    expect(view.getByText(/didn't answer Scarn's request/)).toBeTruthy();
  });
  expect(view.getByRole("link").getAttribute("href")).toBe(
    "https://provider.example/remove",
  );
  expect(refreshes.length).toBeGreaterThan(0);
});

test("readonly MCP details never expose mutation buttons", () => {
  const view = render(
    <McpCapabilityDetails
      row={row}
      projectId={PROJECT_ID}
      capability={{
        ...capability,
        targets: [
          {
            type: "mcp",
            connection: buildConnection({ candidate: buildCandidate() }),
          },
        ],
      }}
    />,
  );
  expect(view.queryAllByRole("button")).toHaveLength(0);
});

test("focus and visibility coalesce checks; completion after unmount is ignored", async () => {
  let finish!: (value: "connected") => void;
  const check = mock(
    () =>
      new Promise<"connected">((resolve) => {
        finish = resolve;
      }),
  );
  function Harness() {
    const flow = useNewTabSignIn(check);
    return (
      <>
        <button
          onClick={() => {
            void flow.begin(URL);
          }}
        >
          Connect
        </button>
        <SignInFeedback
          flow={flow}
          onRetry={() => {
            void flow.begin(URL);
          }}
        />
      </>
    );
  }
  const view = render(<Harness />);
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(
      view
        .getByRole("button", { name: "Check again" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  fireEvent(window, new window.Event("focus"));
  fireEvent(document, new window.Event("visibilitychange"));
  expect(check).toHaveBeenCalledTimes(1);
  view.unmount();
  finish("connected");
  await Promise.resolve();
  fireEvent(window, new window.Event("focus"));
  expect(check).toHaveBeenCalledTimes(1);
});
