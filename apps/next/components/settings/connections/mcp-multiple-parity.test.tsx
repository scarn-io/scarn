import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  ACME_CONNECTOR,
  ACME_PRESET,
  apiState,
  buildAcmeConnection,
  buildCandidate,
  buildConnection,
  cleanup,
  CONNECTION_ID,
  dialog,
  DISCLOSURE,
  fireEvent,
  NOTION_CONNECTOR,
  NOTION_PRESET,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { renderConnections } from "./key-parity-test-support";

beforeEach(resetHarness);
afterEach(cleanup);

const secondId = parseUuidV7("0198f2c4-0000-7000-8000-000000000005");
const second = () =>
  buildConnection({
    id: secondId,
    name: "notion-second",
    account: {
      userName: "Grace",
      workspaceName: "Second workspace",
      identityVerified: true,
    },
  });
const both = () => [buildConnection(), second()];
const catalog = { connectors: [NOTION_CONNECTOR], presets: [NOTION_PRESET] };

test("same-service accounts retain separate identities; disconnect selects only the second raw ID", async () => {
  const revoked = {
    ...second(),
    state: "disconnected" as const,
    account: null,
    connectedBy: null,
    grantedScopes: [],
    reconnectBy: null,
    lastRevocation: {
      outcome: "accepted" as const,
      at: "2026-11-17T12:00:00.000Z",
    },
  };
  apiState.deleteResult = {
    data: {
      connection: revoked,
      revocation: "accepted",
      providerRemovalUrl: NOTION_PRESET.removalUrl,
    },
    error: null,
  };
  const view = renderConnections("service=notion", {
    ...catalog,
    mcpConnections: both(),
  });
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(
    dialog(view).getByText("Connected as Grace in Second workspace"),
  ).toBeTruthy();
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Disconnect notion-second" }),
  );
  expect(apiState.calls).toEqual([]);
  fireEvent.click(dialog(view).getByRole("button", { name: "Disconnect now" }));
  await waitFor(() => {
    expect(
      dialog(view).queryByRole("button", { name: "Disconnect notion-second" }),
    ).toBeNull();
  });
  expect(apiState.calls).toEqual([{ route: "delete", connectionId: secondId }]);
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(
    dialog(view).getByRole("button", { name: "Disconnect notion" }),
  ).toBeTruthy();
  const cards = dialog(view).getAllByRole("region", {
    name: "Notion connection",
  });
  const [firstCard, secondCard] = cards;
  if (!firstCard || !secondCard) throw new Error("Expected both account cards");
  expect(
    within(firstCard).getByText("Connected", { exact: true }),
  ).toBeTruthy();
  expect(within(secondCard).getByText("Not connected")).toBeTruthy();
  view.navigate({
    mcpConnections: [buildConnection(), { ...revoked, version: 9 }],
  });
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(dialog(view).getByText(/Last revocation attempt/)).toBeTruthy();
});

test("same-service reconnect opens a real sign-in step for the selected second ID, never the first", async () => {
  const connections = both();
  const tab = {
    opener: {},
    closed: false,
    location: { href: "" },
    close: mock(() => {}),
  };
  window.open = mock(() => tab as unknown as Window);
  apiState.listResult = { data: connections, error: null };
  apiState.reconnectResult = {
    data: {
      connectionId: secondId,
      authorizationUrl: "https://mcp.notion.com/authorize?second",
    },
    error: null,
  };
  const view = renderConnections("service=notion", {
    ...catalog,
    mcpConnections: connections,
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Reconnect notion-second" }),
  );
  view.navigate();
  expect(dialog(view).getByText(DISCLOSURE)).toBeTruthy();
  fireEvent.click(dialog(view).getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(tab.location.href).toBe("https://mcp.notion.com/authorize?second");
  });
  expect(apiState.calls).toEqual([
    { route: "list" },
    { route: "reconnect", connectionId: secondId },
  ]);
  expect(
    apiState.calls.some((call) => call.connectionId === CONNECTION_ID),
  ).toBe(false);
  expect(connections[0]?.state).toBe("ready");
  fireEvent.click(dialog(view).getByRole("button", { name: "Back" }));
  view.navigate();
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(
    dialog(view).getByRole("button", { name: "Disconnect notion" }),
  ).toBeTruthy();
});

test("confirming the second account uses only its candidate fingerprint and version", async () => {
  const pending = second();
  const candidate = buildCandidate({
    fingerprint: "second-account-fingerprint",
  });
  apiState.confirmResult = { data: { ...pending, version: 12 }, error: null };
  const view = renderConnections("service=notion", {
    ...catalog,
    mcpConnections: [
      buildConnection(),
      {
        ...pending,
        state: "ready_with_pending_reconnect",
        version: 11,
        candidate,
      },
    ],
  });
  fireEvent.click(dialog(view).getByRole("button", { name: "Confirm" }));
  await waitFor(() => {
    expect(dialog(view).queryByRole("button", { name: "Confirm" })).toBeNull();
  });
  expect(apiState.calls).toEqual([
    {
      route: "confirm",
      connectionId: secondId,
      body: {
        candidateId: candidate.id,
        fingerprint: "second-account-fingerprint",
        expectedVersion: 11,
      },
    },
  ]);
  expect(
    dialog(view).getByText("Connected as Ada Lovelace in Analytical Engines"),
  ).toBeTruthy();
  expect(
    dialog(view).getByText("Connected as Grace in Second workspace"),
  ).toBeTruthy();
});

test("a disconnected preset card starts by its own name while another service stays healthy", async () => {
  const acme = buildAcmeConnection({
    state: "disconnected",
    account: null,
    connectedBy: null,
    grantedScopes: [],
    reconnectBy: null,
  });
  const tab = {
    opener: {},
    closed: false,
    location: { href: "" },
    close: mock(() => {}),
  };
  window.open = mock(() => tab as unknown as Window);
  apiState.listResult = { data: [buildConnection(), acme], error: null };
  apiState.startResult = {
    data: {
      connectionId: acme.id,
      authorizationUrl: "https://mcp.acme.example/authorize",
    },
    error: null,
  };
  const view = renderConnections("service=acme-docs", {
    connectors: [NOTION_CONNECTOR, ACME_CONNECTOR],
    presets: [NOTION_PRESET, ACME_PRESET],
    mcpConnections: [buildConnection(), acme],
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Reconnect acme-docs" }),
  );
  view.navigate();
  fireEvent.click(dialog(view).getByRole("button", { name: "Connect" }));
  await waitFor(() => {
    expect(tab.location.href).toBe("https://mcp.acme.example/authorize");
  });
  expect(apiState.calls).toEqual([
    { route: "list" },
    {
      route: "start",
      body: { preset: "acme-docs", name: "acme-docs", choices: {} },
    },
  ]);
});

test("supplied CLI sign-in explains the CLI command and exposes no misleading browser OAuth action", () => {
  const connection = buildConnection({
    preset: null,
    state: "reconnect_required",
    suppliedClient: {
      clientId: "cli-client",
      redirectUri: "http://localhost:3118/callback",
    },
  });
  const view = renderConnections(`service=custom-${connection.id}`, {
    mcpConnections: [connection],
  });
  expect(
    dialog(view).getAllByText("scarn connections reconnect notion").length,
  ).toBeGreaterThan(0);
  expect(
    dialog(view).queryByRole("button", { name: /Reconnect|Connect —|Sign in/ }),
  ).toBeNull();
  expect(
    dialog(view).getByRole("button", { name: "Disconnect notion" }),
  ).toBeTruthy();
  expect(apiState.calls).toEqual([]);
});
