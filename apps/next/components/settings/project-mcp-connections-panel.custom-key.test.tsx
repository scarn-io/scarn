import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  apiState,
  buildConnection,
  cleanup,
  dialog,
  fireEvent,
  renderPanel,
  resetHarness,
  waitFor,
  within,
} from "./project-mcp-connections-panel-test-support";

setDefaultTimeout(15_000);

const SETTINGS_ADMIN = ["secrets:read", "secrets:write", "settings:write"];
const KEY = {
  method: "custom",
  fields: { token: { project: "ACME_TOKEN" } },
  headers: { Authorization: "Bearer {token}" },
};

const acmeKey = (
  overrides: Partial<ManagedConnectionContract> = {},
): ManagedConnectionContract =>
  buildConnection({
    name: "acme",
    label: "acme",
    preset: null,
    resource: "https://mcp.acme.example/mcp",
    issuerOrigin: "https://mcp.acme.example",
    account: null,
    grantedScopes: [],
    reconnectBy: null,
    connectedBy: null,
    key: KEY,
    ...overrides,
  });

const type = (
  view: ReturnType<typeof renderPanel>,
  label: string,
  value: string,
) => {
  fireEvent.change(dialog(view).getByLabelText(label), { target: { value } });
};

/** Custom key connections in Settings → Connections (decision 8). */
describe("ProjectMcpConnectionsPanel custom key connections", () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    cleanup();
  });

  test("adding one needs settings:write too", () => {
    const view = renderPanel(null);

    expect(
      view.queryByRole("button", { name: "Add custom key connection" }),
    ).toBeNull();
  });

  test("a URL, header template and pasted key save a project secret, then the connection", async () => {
    apiState.createSecretResults = [
      {
        data: { id: "s", name: "TOKEN", lastFour: "ab12" },
        error: null,
      },
    ];
    apiState.saveCustomKeyResult = {
      data: {
        ...acmeKey({
          key: { ...KEY, fields: { token: { project: "TOKEN" } } },
        }),
        ...KEY,
      },
      error: null,
    };
    const view = renderPanel(null, { permissions: SETTINGS_ADMIN });

    fireEvent.click(
      view.getByRole("button", { name: "Add custom key connection" }),
    );
    type(view, "Name", "acme");
    type(view, "MCP URL", "https://mcp.acme.example/mcp");
    await waitFor(() => {
      expect(dialog(view).getByLabelText("token value")).toBeTruthy();
    });
    type(view, "token value", "acme-secret-value");
    fireEvent.click(
      dialog(view).getByRole("button", { name: "Save connection" }),
    );

    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    expect(apiState.calls.filter((call) => call.route !== "secrets")).toEqual([
      {
        route: "createSecret",
        body: { name: "TOKEN", value: "acme-secret-value" },
      },
      {
        route: "saveCustomKey",
        name: "acme",
        body: {
          url: "https://mcp.acme.example/mcp",
          headers: { Authorization: "Bearer {token}" },
          fields: { token: { project: "TOKEN" } },
        },
      },
    ]);
    const card = within(
      await view.findByRole("region", { name: "acme connection" }),
    );
    expect(
      card.getByText(/a key sent to https:\/\/mcp\.acme\.example\/mcp/),
    ).toBeTruthy();
    expect(card.getByText("TOKEN")).toBeTruthy();
    expect(view.container.innerHTML).not.toContain("acme-secret-value");
  });

  test("its card shows the URL and secrets; Change opens the dialog prefilled", () => {
    const view = renderPanel(acmeKey(), { permissions: SETTINGS_ADMIN });
    const card = within(view.getByRole("region", { name: "acme connection" }));

    expect(card.queryByText(/Connected from the CLI/)).toBeNull();
    expect(card.getByText("ACME_TOKEN")).toBeTruthy();
    fireEvent.click(card.getByRole("button", { name: "Change" }));

    expect(dialog(view).getByLabelText<HTMLInputElement>("MCP URL").value).toBe(
      "https://mcp.acme.example/mcp",
    );
    expect(dialog(view).getByLabelText<HTMLInputElement>("Name").disabled).toBe(
      true,
    );
  });

  test("without settings:write there's no Change", () => {
    const view = renderPanel(acmeKey());
    const card = within(view.getByRole("region", { name: "acme connection" }));

    expect(card.queryByRole("button", { name: "Change" })).toBeNull();
    expect(card.getByText("ACME_TOKEN")).toBeTruthy();
  });
});
