import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  apiState,
  buildConnection,
  buildConnector,
  cleanup,
  DATADOG_CONNECTOR,
  dialog,
  fireEvent,
  navigationState,
  problem,
  refreshes,
  replaces,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import { ADMIN, renderConnections, secret } from "./key-parity-test-support";

setDefaultTimeout(15_000);
beforeEach(resetHarness);
afterEach(cleanup);

const fields = { token: { project: "DD_TOKEN" } };
const connection = (overrides: Parameters<typeof buildConnection>[0] = {}) =>
  buildConnection({
    name: "datadog",
    label: "Datadog",
    preset: "datadog",
    resource: "https://mcp.datadoghq.eu/api/unstable/mcp-server/mcp",
    account: null,
    key: { method: "token", fields, headers: null },
    ...overrides,
  });
const connectedConnector = () =>
  buildConnector({
    ...DATADOG_CONNECTOR,
    connection: {
      id: connection().id,
      name: "datadog",
      state: "ready",
      reasonCode: null,
      method: "token",
      fields,
      optionChoices: { site: "datadoghq.eu" },
    },
  });
const open = () =>
  renderConnections(
    "service=datadog&connectionCapability=tools&connectionMethod=token",
    { connectors: [DATADOG_CONNECTOR] },
  );
type View = ReturnType<typeof open>;
const type = (view: View, label: string, value: string) =>
  fireEvent.change(dialog(view).getByLabelText(label), { target: { value } });
const save = (view: View) =>
  dialog(view).getByRole("button", { name: "Save connection" });
const loaded = async () => {
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
};

test("a taken new-secret name blocks saving until renamed", async () => {
  apiState.secretsResult = { data: [secret("DD_ACCESS_TOKEN")], error: null };
  const view = open();
  await loaded();
  type(view, "Access token value", "dd-secret-value");
  expect(
    dialog(view).getByText(/A secret named DD_ACCESS_TOKEN already exists/),
  ).toBeTruthy();
  expect(save(view).hasAttribute("disabled")).toBe(true);
  type(view, "Access token secret name", "DD_ACCESS_TOKEN_2");
  expect(save(view).hasAttribute("disabled")).toBe(false);
  expect(apiState.calls.some((call) => call.route === "createSecret")).toBe(
    false,
  );
});

test("OAuth-to-key conflicts explain that disconnection is required", async () => {
  apiState.secretsResult = { data: [secret("DD_TOKEN")], error: null };
  apiState.saveKeyResult = {
    data: null,
    error: problem(409, "MANAGED_CONNECTION_STATE_CONFLICT", "Conflict"),
  };
  const view = open();
  await loaded();
  fireEvent.click(
    dialog(view).getByRole("radio", { name: "Use a project secret" }),
  );
  fireEvent.click(save(view));
  expect(
    await dialog(view).findByText(
      "Datadog is connected with OAuth. Disconnect it first, then save a key.",
    ),
  ).toBeTruthy();
  expect(
    apiState.calls.find((call) => call.route === "saveKey")?.body,
  ).toMatchObject({ fields });
});

test("retrying a failed connection save never creates the pasted secret twice", async () => {
  apiState.createSecretResults = [
    { data: secret("DD_ACCESS_TOKEN"), error: null },
  ];
  apiState.saveKeyResult = {
    data: null,
    error: problem(422, "MANAGED_CONNECTION_OPTION_INVALID", "Unknown choice"),
  };
  const view = open();
  await loaded();
  type(view, "Access token value", "dd-secret-value");
  fireEvent.click(save(view));
  expect(
    await dialog(view).findByText(
      "That choice isn't one Datadog offers. Pick another.",
    ),
  ).toBeTruthy();
  expect(view.baseElement.innerHTML).not.toContain("dd-secret-value");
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

test("pasted keys only reach secret creation, never the connection, URL or saved DOM", async () => {
  apiState.createSecretResults = [
    { data: secret("DD_ACCESS_TOKEN"), error: null },
  ];
  apiState.saveKeyResult = {
    data: {
      ...connection(),
      method: "token",
      optionChoices: { site: "datadoghq.com" },
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    },
    error: null,
  };
  const view = open();
  await loaded();
  type(view, "Access token value", "dd-secret-value");
  expect(
    dialog(view).getByLabelText("Access token value").getAttribute("type"),
  ).toBe("password");
  fireEvent.click(save(view));
  await waitFor(() => {
    expect(refreshes).toHaveLength(1);
  });
  view.navigate();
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
  expect(view.baseElement.innerHTML).not.toContain("dd-secret-value");
  expect(JSON.stringify([navigationState.search, replaces])).not.toContain(
    "dd-secret-value",
  );
});

test("Change prefills the selected key's site and secret", async () => {
  apiState.secretsResult = { data: [secret("DD_TOKEN")], error: null };
  const view = renderConnections("service=datadog", {
    connectors: [connectedConnector()],
    mcpConnections: [connection()],
  });
  expect(dialog(view).getByText("DD_TOKEN")).toBeTruthy();
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Change key for datadog" }),
  );
  view.navigate();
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

test("a missing secret explains repair and blocks saving until replaced", async () => {
  const view = renderConnections("service=datadog", {
    connectors: [connectedConnector()],
    mcpConnections: [
      connection({ state: "reconnect_required", reasonCode: "secret_missing" }),
    ],
  });
  expect(
    dialog(view).getAllByText(/was deleted or renamed/).length,
  ).toBeGreaterThan(0);
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Change key for datadog" }),
  );
  view.navigate();
  expect(
    await dialog(view).findByText(
      /The project has no secret named DD_TOKEN any more/,
    ),
  ).toBeTruthy();
  expect(save(view).hasAttribute("disabled")).toBe(true);
  fireEvent.click(
    dialog(view).getByRole("radio", { name: "Paste a new value" }),
  );
  type(view, "Access token value", "replacement-key");
  expect(save(view).hasAttribute("disabled")).toBe(false);
});

test("Change uses the selected account's raw secret, not the connector snapshot", async () => {
  apiState.secretsResult = {
    data: [secret("DD_TOKEN"), secret("SECOND_TOKEN")],
    error: null,
  };
  const second = connection({
    id: parseUuidV7("0198f2c4-0000-7000-8000-000000000005"),
    name: "datadog-second",
    key: {
      method: "token",
      fields: { token: { project: "SECOND_TOKEN" } },
      headers: null,
    },
  });
  const view = renderConnections("service=datadog", {
    connectors: [connectedConnector()],
    mcpConnections: [connection(), second],
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Change key for datadog-second" }),
  );
  view.navigate();
  await waitFor(() => {
    expect(
      dialog(view).getByRole("combobox", { name: "Access token secret" })
        .textContent,
    ).toBe("SECOND_TOKEN");
  });
  apiState.saveKeyResult = {
    data: null,
    error: problem(422, "MANAGED_CONNECTION_OPTION_INVALID", "Unknown choice"),
  };
  fireEvent.click(save(view));
  await waitFor(() => {
    expect(
      apiState.calls.find((call) => call.route === "saveKey")?.body,
    ).toMatchObject({
      fields: { token: { project: "SECOND_TOKEN" } },
    });
  });
});

test.each(["settings:write", "secrets:write"])(
  "key editing requires %s",
  (missing) => {
    const permissions = ADMIN.filter((permission) => permission !== missing);
    const view = renderConnections(
      "service=datadog",
      {
        connectors: [connectedConnector()],
        mcpConnections: [connection()],
      },
      permissions,
    );
    expect(dialog(view).getByText("DD_TOKEN")).toBeTruthy();
    expect(
      dialog(view).queryByRole("button", { name: /Change key/ }),
    ).toBeNull();
    navigationState.search =
      "service=datadog&connectionCapability=tools&connectionMethod=token";
    view.navigate();
    expect(
      dialog(view).queryByRole("button", { name: "Save connection" }),
    ).toBeNull();
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(false);
  },
);
