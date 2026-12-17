import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  DATADOG_CONNECTOR,
  apiState,
  buildConnection,
  buildConnector,
  cleanup,
  dialog,
  fireEvent,
  problem,
  refreshes,
  renderPanel,
  resetHarness,
  waitFor,
  within,
} from "./project-mcp-connections-panel-test-support";

setDefaultTimeout(15_000);

const PROJECT_SECRET = (name: string) => ({
  id: "0198f2c4-0000-7000-8000-0000000000bb",
  name,
  lastFour: "ab12",
});

const datadogConnection = (
  overrides: Parameters<typeof buildConnection>[0] = {},
) =>
  buildConnection({
    name: "datadog",
    label: "Datadog",
    preset: "datadog",
    resource: "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp",
    account: null,
    grantedScopes: [],
    reconnectBy: null,
    ...overrides,
  });

const savedKeyConnection = (fields: Record<string, { project: string }>) => ({
  ...datadogConnection(),
  method: "token",
  optionChoices: { site: "datadoghq.com" },
  fields,
});

const connectedDatadog = (state: "ready" | "reconnect_required" = "ready") =>
  buildConnector({
    ...DATADOG_CONNECTOR,
    connection: {
      id: datadogConnection().id,
      name: "datadog",
      state,
      reasonCode: state === "ready" ? null : "secret_missing",
      method: "token",
      optionChoices: { site: "datadoghq.eu" },
      fields: { token: { project: "DD_TOKEN" } },
    },
  });

const row = (view: ReturnType<typeof renderPanel>) =>
  within(view.getByRole("region", { name: "Datadog connector" }));

const card = (view: ReturnType<typeof renderPanel>) =>
  within(view.getByRole("region", { name: "Datadog connection" }));

const openConnect = async (view: ReturnType<typeof renderPanel>) => {
  fireEvent.click(row(view).getByRole("button", { name: "Connect Datadog" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
};

const save = (view: ReturnType<typeof renderPanel>) =>
  dialog(view).getByRole("button", { name: "Save connection" });

const type = (
  view: ReturnType<typeof renderPanel>,
  label: string,
  value: string,
) => {
  fireEvent.change(dialog(view).getByLabelText(label), { target: { value } });
};

/** Key connections in Settings → Connections (ADR 0035, decision 10). */
describe("ProjectMcpConnectionsPanel key connections", () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    cleanup();
  });

  test("a pasted key is saved as a project secret, then the connection points at it", async () => {
    apiState.createSecretResults = [
      { data: PROJECT_SECRET("DD_ACCESS_TOKEN"), error: null },
    ];
    apiState.saveKeyResult = {
      data: savedKeyConnection({ token: { project: "DD_ACCESS_TOKEN" } }),
      error: null,
    };
    const view = renderPanel(null, { connectors: [DATADOG_CONNECTOR] });
    await openConnect(view);

    expect(
      dialog(view).getByLabelText<HTMLInputElement>("Access token secret name")
        .value,
    ).toBe("DD_ACCESS_TOKEN");
    expect(save(view).hasAttribute("disabled")).toBe(true);
    type(view, "Access token value", "dd-secret-value");
    fireEvent.click(save(view));

    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    expect(apiState.calls.filter((call) => call.route !== "secrets")).toEqual([
      {
        route: "createSecret",
        body: { name: "DD_ACCESS_TOKEN", value: "dd-secret-value" },
      },
      {
        route: "saveKey",
        connectorId: "datadog",
        body: {
          method: "token",
          optionChoices: { site: "datadoghq.com" },
          fields: { token: { project: "DD_ACCESS_TOKEN" } },
        },
      },
    ]);
    const saved = within(
      await view.findByRole(
        "region",
        { name: "Datadog connection" },
        { timeout: 5000 },
      ),
    );
    expect(saved.getByText("DD_ACCESS_TOKEN")).toBeTruthy();
    expect(
      saved.getByText(/Signs in with Personal or service access token/),
    ).toBeTruthy();
    expect(view.getByText(/Datadog connected/)).toBeTruthy();
    expect(view.container.innerHTML).not.toContain("dd-secret-value");
    expect(refreshes).toHaveLength(1);
  });

  test("a field can use an existing project secret instead", async () => {
    apiState.secretsResult = {
      data: [PROJECT_SECRET("DD_TOKEN")],
      error: null,
    };
    apiState.saveKeyResult = {
      data: savedKeyConnection({ token: { project: "DD_TOKEN" } }),
      error: null,
    };
    const view = renderPanel(null, { connectors: [DATADOG_CONNECTOR] });
    await openConnect(view);

    fireEvent.click(
      dialog(view).getByRole("radio", { name: "Use a project secret" }),
    );
    fireEvent.click(save(view));

    await waitFor(() => {
      expect(apiState.calls.some((call) => call.route === "saveKey")).toBe(
        true,
      );
    });
    expect(apiState.calls.some((call) => call.route === "createSecret")).toBe(
      false,
    );
    expect(apiState.calls.at(-1)?.body).toMatchObject({
      fields: { token: { project: "DD_TOKEN" } },
    });
  });

  test("a new secret's name that's taken must be changed first", async () => {
    apiState.secretsResult = {
      data: [PROJECT_SECRET("DD_ACCESS_TOKEN")],
      error: null,
    };
    const view = renderPanel(null, { connectors: [DATADOG_CONNECTOR] });
    await openConnect(view);

    type(view, "Access token value", "dd-secret-value");

    expect(
      dialog(view).getByText(/A secret named DD_ACCESS_TOKEN already exists/),
    ).toBeTruthy();
    expect(save(view).hasAttribute("disabled")).toBe(true);
    type(view, "Access token secret name", "DD_ACCESS_TOKEN_2");
    expect(save(view).hasAttribute("disabled")).toBe(false);
  });

  test("an OAuth connection must be disconnected first", async () => {
    apiState.secretsResult = {
      data: [PROJECT_SECRET("DD_TOKEN")],
      error: null,
    };
    apiState.saveKeyResult = {
      data: null,
      error: problem(409, "MANAGED_CONNECTION_STATE_CONFLICT", "Conflict"),
    };
    const view = renderPanel(null, { connectors: [DATADOG_CONNECTOR] });
    await openConnect(view);

    fireEvent.click(
      dialog(view).getByRole("radio", { name: "Use a project secret" }),
    );
    fireEvent.click(save(view));

    expect(
      await dialog(view).findByText(
        "Datadog is connected with OAuth. Disconnect it first, then save a key.",
      ),
    ).toBeTruthy();
  });

  test("a saved secret isn't created again when the connection save is retried", async () => {
    apiState.createSecretResults = [
      { data: PROJECT_SECRET("DD_ACCESS_TOKEN"), error: null },
    ];
    apiState.saveKeyResult = {
      data: null,
      error: problem(
        422,
        "MANAGED_CONNECTION_OPTION_INVALID",
        "Unknown choice",
      ),
    };
    const view = renderPanel(null, { connectors: [DATADOG_CONNECTOR] });
    await openConnect(view);
    type(view, "Access token value", "dd-secret-value");
    fireEvent.click(save(view));

    expect(
      await dialog(view).findByText(
        "That choice isn't one Datadog offers. Pick another.",
      ),
    ).toBeTruthy();
    fireEvent.click(save(view));

    await waitFor(() => {
      expect(
        apiState.calls.filter((call) => call.route === "saveKey"),
      ).toHaveLength(2);
    });
    expect(
      apiState.calls.filter((call) => call.route === "createSecret"),
    ).toHaveLength(1);
  });

  test("a key connection's card shows its secrets; Change opens the dialog prefilled", async () => {
    apiState.secretsResult = {
      data: [PROJECT_SECRET("DD_TOKEN")],
      error: null,
    };
    const view = renderPanel(datadogConnection(), {
      connectors: [connectedDatadog()],
    });

    expect(card(view).getByText("DD_TOKEN")).toBeTruthy();
    fireEvent.click(card(view).getByRole("button", { name: "Change" }));

    expect(
      dialog(view).getByText("Change the Datadog connection"),
    ).toBeTruthy();
    expect(
      dialog(view).getByRole("combobox", { name: "Datadog site" }).textContent,
    ).toBe("EU1");
    await waitFor(() => {
      expect(
        dialog(view).getByRole("combobox", { name: "Access token secret" })
          .textContent,
      ).toBe("DD_TOKEN");
    });
  });

  test("a key connection missing its secret offers Change and says why", async () => {
    const view = renderPanel(
      datadogConnection({
        state: "reconnect_required",
        reasonCode: "secret_missing",
      }),
      { connectors: [connectedDatadog("reconnect_required")] },
    );

    expect(card(view).getByText(/was deleted or renamed/)).toBeTruthy();
    fireEvent.click(card(view).getByRole("button", { name: "Change" }));

    expect(
      await dialog(view).findByText(
        /The project has no secret named DD_TOKEN any more/,
      ),
    ).toBeTruthy();
    expect(save(view).hasAttribute("disabled")).toBe(true);
  });
});
