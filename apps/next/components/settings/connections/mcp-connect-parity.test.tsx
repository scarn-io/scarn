import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  ACME_CONNECTOR,
  ACME_CONNECTION_ID,
  ACME_PRESET,
  apiState,
  buildConnection,
  cleanup,
  dialog,
  disclosureFor,
  fireEvent,
  NOTION_CONNECTOR,
  NOTION_PRESET,
  problem,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections } from "./key-parity-test-support";

beforeEach(resetHarness);
afterEach(cleanup);

test("adding a catalog preset opens its actual flow with its own disclosure and API body", async () => {
  const tab = {
    opener: {},
    closed: false,
    location: { href: "" },
    close: mock(() => {}),
  };
  window.open = mock(() => tab as unknown as Window);
  apiState.startResult = {
    data: {
      connectionId: ACME_CONNECTION_ID,
      authorizationUrl: "https://mcp.acme.example/authorize",
    },
    error: null,
  };
  const view = renderConnections("service=acme-docs", {
    connectors: [NOTION_CONNECTOR, ACME_CONNECTOR],
    presets: [NOTION_PRESET, ACME_PRESET],
    mcpConnections: [buildConnection()],
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Connect — Sign in" }),
  );
  view.navigate();
  expect(dialog(view).getByText(disclosureFor("Acme docs"))).toBeTruthy();
  expect(apiState.calls).toEqual([]);
  fireEvent.click(dialog(view).getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(tab.location.href).toBe("https://mcp.acme.example/authorize");
  });
  expect(tab.opener).toBeNull();
  expect(apiState.calls).toEqual([
    { route: "list" },
    {
      route: "start",
      body: { preset: "acme-docs", name: "acme-docs", choices: {} },
    },
  ]);
});

test("failed catalog sign-in keeps the real dialog open with the API message and retry", async () => {
  const close = mock(() => {});
  window.open = mock(
    () =>
      ({
        opener: null,
        closed: false,
        location: { href: "about:blank" },
        close,
      }) as unknown as Window,
  );
  apiState.startResult = {
    data: null,
    error: problem(
      409,
      "MANAGED_CONNECTION_STATE_CONFLICT",
      "This project is already connected.",
    ),
  };
  const view = renderConnections("service=notion", {
    connectors: [NOTION_CONNECTOR],
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Connect — Sign in" }),
  );
  view.navigate();
  fireEvent.click(dialog(view).getByRole("button", { name: "Connect" }));
  expect(
    await dialog(view).findByText("This project is already connected."),
  ).toBeTruthy();
  expect(dialog(view).getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(close).toHaveBeenCalledTimes(1);
});

test("connected details preserve account, scopes, connecting user, and reconnect date", () => {
  const view = renderConnections("service=notion", {
    connectors: [NOTION_CONNECTOR],
    mcpConnections: [buildConnection()],
  });
  const card = within(
    dialog(view).getByRole("region", { name: "Notion connection" }),
  );
  expect(
    card.getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(card.getByText("read")).toBeTruthy();
  expect(card.getByText("write")).toBeTruthy();
  expect(card.getByText("Connected by ada")).toBeTruthy();
  expect(card.getByText(/^Reconnect by /)).toBeTruthy();
  expect(card.queryByText(/Last revocation attempt/)).toBeNull();
  expect(
    card.queryByRole("link", { name: "Notion's connections settings" }),
  ).toBeNull();
});

test("reconnect-required explains the provider failure and offers the selected reconnect", () => {
  const view = renderConnections("service=notion", {
    connectors: [NOTION_CONNECTOR],
    mcpConnections: [
      buildConnection({
        state: "reconnect_required",
        reasonCode: "refresh_failed",
      }),
    ],
  });
  expect(
    dialog(view).getAllByText(
      "Notion stopped accepting this connection. Reconnect to keep using it.",
    ).length,
  ).toBeGreaterThan(0);
  expect(
    dialog(view).getByRole("button", { name: "Reconnect notion" }),
  ).toBeTruthy();
});
