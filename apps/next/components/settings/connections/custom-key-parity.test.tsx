import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  apiState,
  buildConnection,
  cleanup,
  dialog,
  fireEvent,
  navigationState,
  refreshes,
  replaces,
  resetHarness,
  waitFor,
} from "../project-mcp-connections-panel-test-support";
import { ADMIN, renderConnections, secret } from "./key-parity-test-support";

setDefaultTimeout(15_000);
beforeEach(resetHarness);
afterEach(cleanup);

const key = {
  method: "custom",
  fields: { token: { project: "ACME_TOKEN" } },
  headers: { Authorization: "Bearer {token}" },
};
const acme = () =>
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
    key,
  });
const open = (permissions = ADMIN) =>
  renderConnections(
    `service=custom-${acme().id}`,
    { mcpConnections: [acme()] },
    permissions,
  );

test("adding a custom URL and pasted key saves the secret before its reference", async () => {
  apiState.createSecretResults = [{ data: secret("TOKEN"), error: null }];
  apiState.saveCustomKeyResult = { data: { ...acme(), ...key }, error: null };
  const view = renderConnections("service=custom");
  fireEvent.click(dialog(view).getByRole("button", { name: "Headers" }));
  fireEvent.change(dialog(view).getByLabelText("Name"), {
    target: { value: "acme" },
  });
  fireEvent.change(dialog(view).getByLabelText("MCP URL"), {
    target: { value: acme().resource },
  });
  fireEvent.change(dialog(view).getByLabelText("token value"), {
    target: { value: "new-acme-secret" },
  });
  await waitFor(() => {
    expect(
      dialog(view)
        .getByRole("button", { name: "Save connection" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Save connection" }),
  );
  await waitFor(() => {
    expect(refreshes).toHaveLength(1);
  });
  view.navigate();
  expect(apiState.calls.filter((call) => call.route !== "secrets")).toEqual([
    {
      route: "createSecret",
      body: { name: "TOKEN", value: "new-acme-secret" },
    },
    {
      route: "saveCustomKey",
      name: "acme",
      body: {
        url: acme().resource,
        headers: key.headers,
        fields: { token: { project: "TOKEN" } },
      },
    },
  ]);
  expect(view.baseElement.innerHTML).not.toContain("new-acme-secret");
  expect(JSON.stringify([navigationState.search, replaces])).not.toContain(
    "new-acme-secret",
  );
});

test("Change edits the real custom-key body with URL, headers, secret and immutable name prefilled", async () => {
  apiState.secretsResult = { data: [secret("ACME_TOKEN")], error: null };
  apiState.saveCustomKeyResult = { data: { ...acme(), ...key }, error: null };
  const view = open();
  expect(dialog(view).getByText("ACME_TOKEN")).toBeTruthy();
  expect(
    dialog(view).getAllByText("https://mcp.acme.example/mcp").length,
  ).toBeGreaterThan(0);
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Change key for acme" }),
  );
  view.navigate();
  expect(navigationState.search).toContain("connectionMethod=custom");
  expect(dialog(view).getByLabelText<HTMLInputElement>("Name").value).toBe(
    "acme",
  );
  expect(dialog(view).getByLabelText<HTMLInputElement>("Name").disabled).toBe(
    true,
  );
  expect(dialog(view).getByLabelText<HTMLInputElement>("MCP URL").value).toBe(
    "https://mcp.acme.example/mcp",
  );
  expect(dialog(view).getByDisplayValue("Authorization")).toBeTruthy();
  expect(dialog(view).getByDisplayValue("Bearer {token}")).toBeTruthy();
  await waitFor(() => {
    expect(
      dialog(view).getByRole("combobox", { name: "token secret" }).textContent,
    ).toBe("ACME_TOKEN");
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Save connection" }),
  );
  await waitFor(() => {
    expect(refreshes).toHaveLength(1);
  });
  expect(apiState.calls.find((call) => call.route === "saveCustomKey")).toEqual(
    {
      route: "saveCustomKey",
      name: "acme",
      body: {
        url: acme().resource,
        headers: key.headers,
        fields: key.fields,
      },
    },
  );
  expect(apiState.calls.some((call) => call.route === "createSecret")).toBe(
    false,
  );
});

test("a pasted replacement stays out of connection payloads, URLs and saved DOM", async () => {
  apiState.secretsResult = { data: [secret("ACME_TOKEN")], error: null };
  apiState.createSecretResults = [{ data: secret("TOKEN"), error: null }];
  apiState.saveCustomKeyResult = { data: { ...acme(), ...key }, error: null };
  const view = open();
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Change key for acme" }),
  );
  view.navigate();
  await waitFor(() => {
    expect(
      dialog(view).getByRole("combobox", { name: "token secret" }).textContent,
    ).toBe("ACME_TOKEN");
  });
  fireEvent.click(
    dialog(view).getByRole("radio", { name: "Paste a new value" }),
  );
  const input = dialog(view).getByLabelText("token value");
  expect(input.getAttribute("type")).toBe("password");
  fireEvent.change(input, { target: { value: "acme-secret-value" } });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Save connection" }),
  );
  await waitFor(() => {
    expect(refreshes).toHaveLength(1);
  });
  view.navigate();
  expect(
    apiState.calls.find((call) => call.route === "createSecret")?.body,
  ).toEqual({
    name: "TOKEN",
    value: "acme-secret-value",
  });
  expect(
    apiState.calls.find((call) => call.route === "saveCustomKey")?.body,
  ).toEqual({
    url: acme().resource,
    headers: key.headers,
    fields: { token: { project: "TOKEN" } },
  });
  expect(view.baseElement.innerHTML).not.toContain("acme-secret-value");
  expect(JSON.stringify([navigationState.search, replaces])).not.toContain(
    "acme-secret-value",
  );
});

test.each(["settings:write", "secrets:write"])(
  "custom-key Change requires %s, including direct URLs",
  (missing) => {
    const view = open(ADMIN.filter((permission) => permission !== missing));
    expect(dialog(view).getByText("ACME_TOKEN")).toBeTruthy();
    expect(
      dialog(view).queryByRole("button", { name: "Change key for acme" }),
    ).toBeNull();
    navigationState.search +=
      "&connectionCapability=tools&connectionMethod=custom";
    view.navigate();
    expect(dialog(view).queryByLabelText("MCP URL")).toBeNull();
    expect(
      dialog(view).queryByRole("button", { name: "Save connection" }),
    ).toBeNull();
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(false);
    navigationState.search = "service=add";
    view.navigate();
    expect(
      dialog(view).queryByRole("button", { name: "Add a custom MCP server" }),
    ).toBeNull();
    navigationState.search = "service=custom";
    view.navigate();
    expect(dialog(view).queryByRole("button", { name: "Headers" })).toBeNull();
    expect(dialog(view).queryByLabelText("MCP URL")).toBeNull();
  },
);
