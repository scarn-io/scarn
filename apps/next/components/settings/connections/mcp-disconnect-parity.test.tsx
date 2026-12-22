import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  apiState,
  buildConnection,
  cleanup,
  CONNECTION_ID,
  dialog,
  fireEvent,
  NOTION_CONNECTOR,
  NOTION_PRESET,
  resetHarness,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections } from "./key-parity-test-support";

beforeEach(resetHarness);
afterEach(cleanup);

const removalUrl = "https://www.notion.so/profile/integrations";
const at = "2026-11-17T12:00:00.000Z";
const disconnected = {
  state: "disconnected" as const,
  account: null,
  connectedBy: null,
  grantedScopes: [],
  reconnectBy: null,
};

test.each([true, false])(
  "accepted disconnect reports provider acceptance with removal URL only when present (%s)",
  async (hasRemoval) => {
    const revoked = buildConnection({
      ...disconnected,
      preset: hasRemoval ? "notion" : null,
      lastRevocation: { outcome: "accepted", at },
    });
    apiState.deleteResult = {
      data: {
        connection: revoked,
        revocation: "accepted",
        providerRemovalUrl: hasRemoval ? removalUrl : null,
      },
      error: null,
    };
    const view = renderConnections(
      hasRemoval ? "service=notion" : `service=custom-${CONNECTION_ID}`,
      {
        mcpConnections: [
          buildConnection({ preset: hasRemoval ? "notion" : null }),
        ],
        connectors: [NOTION_CONNECTOR],
        presets: [NOTION_PRESET],
      },
    );
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Disconnect notion" }),
    );
    expect(
      dialog(view).getByText(/Steps using this connection will stop working/),
    ).toBeTruthy();
    expect(apiState.calls).toEqual([]);
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Keep connection" }),
    );
    expect(
      dialog(view).queryByRole("button", { name: "Disconnect now" }),
    ).toBeNull();
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Disconnect notion" }),
    );
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Disconnect now" }),
    );
    expect(
      await dialog(view).findAllByText(
        "Notion accepted Scarn's request to revoke this connection's access.",
      ),
    ).not.toHaveLength(0);
    expect(apiState.calls).toEqual([
      { route: "delete", connectionId: CONNECTION_ID },
    ]);
    const links = dialog(view).queryAllByRole("link", {
      name: "Notion's connections settings",
    });
    expect(links.length > 0).toBe(hasRemoval);
    for (const link of links)
      expect(link.getAttribute("href")).toBe(removalUrl);
    expect(
      dialog(view).queryByRole("button", { name: "Disconnect notion" }),
    ).toBeNull();

    view.navigate({ mcpConnections: [{ ...revoked, version: 6 }] });
    const card = within(
      dialog(view).getByRole("region", { name: "Notion connection" }),
    );
    expect(card.getByText(/accepted Scarn's request/)).toBeTruthy();
    expect(
      card
        .getByText(/Last revocation attempt/)
        .querySelector("time")
        ?.getAttribute("datetime"),
    ).toBe(at);
    expect(card.queryAllByRole("link").length > 0).toBe(hasRemoval);
  },
);

test.each([
  ["accepted", /accepted Scarn's request/],
  ["failed", /refused.*Scarn can't confirm it was revoked/],
  ["unconfirmed", /didn't answer.*Scarn can't confirm it was revoked/],
] as const)(
  "fresh server props retain %s revocation history for read-only viewers",
  (outcome, message) => {
    const view = renderConnections(
      "service=notion",
      {
        mcpConnections: [buildConnection()],
        connectors: [NOTION_CONNECTOR],
        presets: [NOTION_PRESET],
      },
      ["secrets:read"],
    );
    view.navigate({
      mcpConnections: [
        buildConnection({
          ...disconnected,
          lastRevocation: { outcome, at },
          version: 8,
        }),
      ],
    });
    const card = within(
      dialog(view).getByRole("region", { name: "Notion connection" }),
    );
    expect(card.getByText(message)).toBeTruthy();
    expect(
      card
        .getByRole("link", { name: "Notion's connections settings" })
        .getAttribute("href"),
    ).toBe(removalUrl);
    expect(
      card
        .getByText(/Last revocation attempt/)
        .querySelector("time")
        ?.getAttribute("datetime"),
    ).toBe(at);
    expect(
      dialog(view).queryByRole("button", { name: /Disconnect|Reconnect/ }),
    ).toBeNull();
  },
);

test("unconfirmed disconnect never claims provider acceptance", async () => {
  apiState.deleteResult = {
    data: {
      connection: buildConnection(disconnected),
      revocation: "unconfirmed",
      providerRemovalUrl: removalUrl,
    },
    error: null,
  };
  const view = renderConnections("service=notion", {
    mcpConnections: [buildConnection()],
    connectors: [NOTION_CONNECTOR],
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Disconnect notion" }),
  );
  fireEvent.click(dialog(view).getByRole("button", { name: "Disconnect now" }));
  expect(
    await dialog(view).findByText(/Scarn can't confirm it was revoked/),
  ).toBeTruthy();
  expect(dialog(view).queryByText(/accepted Scarn's request/)).toBeNull();
  expect(
    dialog(view)
      .getByRole("link", { name: "Notion's connections settings" })
      .getAttribute("href"),
  ).toBe(removalUrl);
});
