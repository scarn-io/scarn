import {
  afterEach,
  beforeEach,
  expect,
  mock,
  setDefaultTimeout,
  test,
} from "bun:test";
import type {
  HttpConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import {
  ACME_CONNECTION_ID,
  apiState,
  buildConnection,
  cleanup,
  dialog,
  fireEvent,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections, secret } from "./key-parity-test-support";

Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});
setDefaultTimeout(15_000);
beforeEach(resetHarness);
afterEach(cleanup);

const LIST = {
  name: "list_invoices",
  description: "Lists invoices, newest first, with their status and totals.",
  method: "GET" as const,
  path: "/invoices",
};

const OAUTH = {
  authorizationUrl: "https://auth.acme.example/authorize",
  tokenUrl: "https://auth.acme.example/token",
  scopes: ["invoices:read", "offline_access"],
  authorizeParams: { prompt: "consent" },
  client: {
    clientId: "scarn-client",
    clientSecret: { project: "ACME_CLIENT_SECRET" },
  },
};

const acme = (
  overrides: Partial<ManagedConnectionContract> = {},
): ManagedConnectionContract =>
  buildConnection({
    name: "acme",
    label: "Acme",
    preset: null,
    kind: "http",
    http: {
      baseUrl: "https://api.acme.example/v1",
      operations: [LIST],
      requestTool: false,
      readOnly: true,
      oauth: OAUTH,
    },
    resource: "https://api.acme.example/v1",
    issuerOrigin: "https://api.acme.example",
    account: null,
    grantedScopes: [],
    reconnectBy: null,
    connectedBy: null,
    key: null,
    state: "disconnected",
    ...overrides,
  });

const saved = (): HttpConnectionContract => ({
  ...acme(),
  method: "custom",
  fields: {},
  headers: {},
  query: {},
  warnings: [],
  suggestedConnector: null,
});

const change = (
  scope: ReturnType<typeof dialog>,
  label: string | RegExp,
  value: string,
) => {
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
};

const openTab = () => {
  const tab = {
    opener: {},
    closed: false,
    location: { href: "" },
    close: mock(() => {}),
  };
  window.open = mock(() => tab as unknown as Window);
  return tab;
};

test("an OAuth 2 HTTP API saves its settings with no key, then signs in", async () => {
  apiState.createSecretResults = [
    { data: secret("CLIENT_SECRET"), error: null },
  ];
  apiState.saveHttpResult = { data: saved(), error: null };
  apiState.listResult = { data: [acme()], error: null };
  apiState.connectHttpResult = {
    data: {
      connectionId: ACME_CONNECTION_ID,
      authorizationUrl: "https://auth.acme.example/authorize?state=s",
    },
    error: null,
  };
  const tab = openTab();
  const view = renderConnections("service=custom");
  const scope = dialog(view);
  fireEvent.click(scope.getByRole("button", { name: "HTTP API" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
  change(scope, "Name", "acme");
  change(scope, "Base URL", "https://api.acme.example/v1");
  fireEvent.click(scope.getByRole("button", { name: "Add operation" }));
  const editor = within(scope.getByRole("group", { name: "New operation" }));
  change(editor, "Tool name", LIST.name);
  change(editor, "Path", LIST.path);
  change(editor, "Description", LIST.description);
  fireEvent.click(editor.getByRole("button", { name: "Save operation" }));

  fireEvent.click(scope.getByLabelText("OAuth 2"));
  expect(scope.queryByRole("group", { name: "Headers" })).toBeNull();
  const oauth = within(scope.getByRole("group", { name: "OAuth 2 settings" }));
  expect(oauth.getByText(/oauth\/mcp\/callback/)).toBeTruthy();
  expect(oauth.getByText("http://127.0.0.1/callback")).toBeTruthy();
  change(oauth, "Authorize URL", OAUTH.authorizationUrl);
  change(oauth, "Token URL", OAUTH.tokenUrl);
  change(oauth, "Scopes", "invoices:read, offline_access");
  fireEvent.click(oauth.getByRole("button", { name: "Add parameter" }));
  change(oauth, "Parameter", "prompt");
  change(oauth, "Parameter value", "consent");
  change(oauth, "Client ID", "scarn-client");
  change(oauth, "Client secret value", "shh");

  const button = scope.getByRole("button", { name: "Save connection" });
  await waitFor(() => {
    expect(button.hasAttribute("disabled")).toBe(false);
  });
  fireEvent.click(button);
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "saveHttp")).toBe(true);
  });
  expect(apiState.calls.find((call) => call.route === "createSecret")).toEqual({
    route: "createSecret",
    body: { name: "CLIENT_SECRET", value: "shh" },
  });
  expect(apiState.calls.find((call) => call.route === "saveHttp")).toEqual({
    route: "saveHttp",
    name: "acme",
    body: {
      baseUrl: "https://api.acme.example/v1",
      operations: [LIST],
      requestTool: false,
      readOnly: true,
      headers: {},
      query: {},
      fields: {},
      oauth: {
        ...OAUTH,
        client: {
          clientId: "scarn-client",
          clientSecret: { project: "CLIENT_SECRET" },
        },
      },
    },
  });

  const signIn = await waitFor(() =>
    scope.getByRole("button", { name: "Sign in to Acme" }),
  );
  fireEvent.click(signIn);
  await waitFor(() => {
    expect(tab.location.href).toBe(
      "https://auth.acme.example/authorize?state=s",
    );
  });
  expect(apiState.calls.find((call) => call.route === "connectHttp")).toEqual({
    route: "connectHttp",
    name: "acme",
  });
});

test("reserved authorize parameters and non-https URLs block saving", () => {
  const view = renderConnections("service=custom");
  const scope = dialog(view);
  fireEvent.click(scope.getByRole("button", { name: "HTTP API" }));
  fireEvent.click(scope.getByLabelText("OAuth 2"));
  const oauth = within(scope.getByRole("group", { name: "OAuth 2 settings" }));
  change(oauth, "Authorize URL", "http://auth.acme.example/authorize");
  fireEvent.click(oauth.getByRole("button", { name: "Add parameter" }));
  change(oauth, "Parameter", "redirect_uri");
  expect(oauth.getByText(/must be a public https URL/)).toBeTruthy();
  expect(oauth.getByText(/can't set redirect_uri/)).toBeTruthy();
  expect(
    scope
      .getByRole("button", { name: "Save connection" })
      .hasAttribute("disabled"),
  ).toBe(true);
});

test("editing an OAuth HTTP connection prefills its settings", async () => {
  apiState.secretsResult = {
    data: [secret("ACME_CLIENT_SECRET")],
    error: null,
  };
  const connection = acme();
  const view = renderConnections(`service=custom-${connection.id}`, {
    mcpConnections: [connection],
  });
  fireEvent.click(dialog(view).getByRole("button", { name: "Edit acme" }));
  view.navigate();
  const scope = dialog(view);
  expect(scope.getByLabelText<HTMLInputElement>("OAuth 2").checked).toBe(true);
  const oauth = within(scope.getByRole("group", { name: "OAuth 2 settings" }));
  expect(oauth.getByLabelText<HTMLInputElement>("Authorize URL").value).toBe(
    OAUTH.authorizationUrl,
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Scopes").value).toBe(
    "invoices:read offline_access",
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Parameter").value).toBe(
    "prompt",
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Client ID").value).toBe(
    "scarn-client",
  );
  await waitFor(() => {
    expect(
      oauth.getByRole("combobox", { name: "Client secret secret" }).textContent,
    ).toBe("ACME_CLIENT_SECRET");
  });
});

test("an OAuth HTTP connection whose token was rejected reconnects from its details", async () => {
  apiState.listResult = {
    data: [acme({ state: "reconnect_required", reasonCode: "token_rejected" })],
    error: null,
  };
  apiState.connectHttpResult = {
    data: {
      connectionId: ACME_CONNECTION_ID,
      authorizationUrl: "https://auth.acme.example/authorize?state=r",
    },
    error: null,
  };
  const tab = openTab();
  const connection = acme({
    state: "reconnect_required",
    reasonCode: "token_rejected",
  });
  const view = renderConnections(`service=custom-${connection.id}`, {
    mcpConnections: [connection],
  });
  fireEvent.click(dialog(view).getByRole("button", { name: "Reconnect acme" }));
  view.navigate();
  const scope = dialog(view);
  expect(
    scope.getByText(/Acme refused this connection's sign-in/),
  ).toBeTruthy();
  fireEvent.click(scope.getByRole("button", { name: "Reconnect to Acme" }));
  await waitFor(() => {
    expect(tab.location.href).toBe(
      "https://auth.acme.example/authorize?state=r",
    );
  });
  expect(apiState.calls.some((call) => call.route === "connectHttp")).toBe(
    true,
  );
});
