import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type {
  HttpConnectionContract,
  ManagedConnectionContract,
} from "@scarn/api/frontend-contracts";
import {
  apiState,
  buildConnection,
  cleanup,
  dialog,
  fireEvent,
  problem,
  refreshes,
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
const REFUND = {
  name: "refund_invoice",
  description: "Refunds an invoice in full and returns the refund.",
  method: "POST" as const,
  path: "/invoices/{id}/refunds",
  params: { path: { id: { type: "string" } } },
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
      operations: [LIST, REFUND],
      requestTool: false,
      readOnly: true,
    },
    resource: "https://api.acme.example/v1",
    issuerOrigin: "https://api.acme.example",
    account: null,
    grantedScopes: [],
    reconnectBy: null,
    connectedBy: null,
    key: {
      method: "custom",
      fields: { token: { project: "ACME_TOKEN" } },
      headers: { Authorization: "Bearer {token}" },
      query: {},
    },
    ...overrides,
  });

const saved = (
  overrides: Partial<HttpConnectionContract> = {},
): HttpConnectionContract => ({
  ...acme(),
  method: "custom",
  fields: { token: { project: "TOKEN" } },
  headers: { Authorization: "Bearer {token}" },
  query: {},
  warnings: [],
  suggestedConnector: null,
  ...overrides,
});

const change = (
  scope: ReturnType<typeof dialog>,
  label: string | RegExp,
  value: string,
) => {
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
};

const openNew = async () => {
  const view = renderConnections("service=custom");
  fireEvent.click(dialog(view).getByRole("button", { name: "HTTP API" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
  return view;
};

const fillNew = (view: Awaited<ReturnType<typeof openNew>>) => {
  const scope = dialog(view);
  change(scope, "Name", "acme");
  change(scope, "Base URL", "https://api.acme.example/v1");
  fireEvent.click(scope.getByRole("button", { name: "Add operation" }));
  const editor = within(scope.getByRole("group", { name: "New operation" }));
  change(editor, "Tool name", LIST.name);
  change(editor, "Path", LIST.path);
  change(editor, "Description", LIST.description);
  fireEvent.click(editor.getByRole("button", { name: "Save operation" }));
  change(scope, "token value", "secret-value");
};

const save = async (view: Awaited<ReturnType<typeof openNew>>) => {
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
};

test("HTTP API saves base URL, an operation and the key, read-only by default", async () => {
  apiState.createSecretResults = [{ data: secret("TOKEN"), error: null }];
  apiState.saveHttpResult = { data: saved(), error: null };
  const view = await openNew();
  expect(dialog(view).getByText(/API responses are data/)).toBeTruthy();
  fillNew(view);
  await save(view);
  await waitFor(() => {
    expect(refreshes).toHaveLength(1);
  });
  expect(apiState.calls.find((call) => call.route === "saveHttp")).toEqual({
    route: "saveHttp",
    name: "acme",
    body: {
      baseUrl: "https://api.acme.example/v1",
      operations: [LIST],
      requestTool: false,
      readOnly: true,
      headers: { Authorization: "Bearer {token}" },
      query: {},
      fields: { token: { project: "TOKEN" } },
    },
  });
  expect(dialog(view).getByText(/Saved acme/)).toBeTruthy();
});

test("422 operation problems are listed", async () => {
  apiState.createSecretResults = [{ data: secret("TOKEN"), error: null }];
  apiState.saveHttpResult = {
    data: null,
    error: {
      status: 422,
      value: {
        status: 422,
        code: "MANAGED_CONNECTION_OPERATIONS_INVALID",
        detail: "The operations can't be saved",
        meta: { problems: ["operations[0] (list_invoices): path is bad"] },
      },
    },
  };
  const view = await openNew();
  fillNew(view);
  await save(view);
  await waitFor(() => {
    expect(
      dialog(view).getByText("operations[0] (list_invoices): path is bad"),
    ).toBeTruthy();
  });
  expect(dialog(view).getByText(/Some operations can't be saved/)).toBeTruthy();
});

test("save warnings and the suggested catalog connector are shown", async () => {
  apiState.createSecretResults = [{ data: secret("TOKEN"), error: null }];
  apiState.saveHttpResult = {
    data: saved({
      warnings: ["list_invoices: the description is missing or short"],
      suggestedConnector: { id: "stripe", label: "Stripe" },
    }),
    error: null,
  };
  const view = await openNew();
  fillNew(view);
  await save(view);
  await waitFor(() => {
    expect(
      dialog(view).getByText(
        "list_invoices: the description is missing or short",
      ),
    ).toBeTruthy();
  });
  expect(dialog(view).getByText(/Scarn has a Stripe connector/)).toBeTruthy();
});

test("a query-string key warns about access logs", async () => {
  const view = await openNew();
  fireEvent.click(dialog(view).getByRole("button", { name: "Add query key" }));
  expect(dialog(view).getByText(/provider's access logs/)).toBeTruthy();
});

const openExisting = (connection = acme()) => {
  apiState.secretsResult = { data: [secret("ACME_TOKEN")], error: null };
  const view = renderConnections(`service=custom-${connection.id}`, {
    mcpConnections: [connection],
  });
  fireEvent.click(dialog(view).getByRole("button", { name: "Edit acme" }));
  view.navigate();
  return view;
};

test("editing an HTTP connection prefills it, and the read-only switch lists the writes it unlocks", async () => {
  apiState.saveHttpResult = { data: saved(), error: null };
  const view = openExisting();
  const scope = dialog(view);
  expect(scope.getByLabelText<HTMLInputElement>("Name").disabled).toBe(true);
  expect(scope.getByLabelText<HTMLInputElement>("Base URL").value).toBe(
    "https://api.acme.example/v1",
  );
  expect(scope.getByText("list_invoices")).toBeTruthy();
  expect(scope.getByText("refund_invoice")).toBeTruthy();
  expect(scope.getByLabelText("Write operations").textContent).toBe(
    "Turning this off also serves: refund_invoice (POST /invoices/{id}/refunds)",
  );
  fireEvent.click(scope.getByRole("switch", { name: /Read-only: serve only/ }));
  expect(scope.getByLabelText("Write operations").textContent).toContain(
    "Also serving: refund_invoice",
  );
  await waitFor(() => {
    expect(
      scope.getByRole("combobox", { name: "token secret" }).textContent,
    ).toBe("ACME_TOKEN");
  });
  await save(view);
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "saveHttp")).toBe(true);
  });
  expect(
    apiState.calls.find((call) => call.route === "saveHttp")?.body,
  ).toMatchObject({
    readOnly: false,
    operations: [LIST, REFUND],
    fields: { token: { project: "ACME_TOKEN" } },
  });
});

test("try calls an operation and shows the result and error results", async () => {
  apiState.callHttpResults = [
    {
      data: { isError: false, content: [{ type: "text", text: "3 invoices" }] },
      error: null,
    },
    {
      data: { isError: true, content: [{ type: "text", text: "HTTP 404" }] },
      error: null,
    },
    {
      data: null,
      error: problem(
        422,
        "MANAGED_HTTP_TOOL_CALL_INVALID",
        "limit must be a number",
      ),
    },
  ];
  const view = openExisting();
  const scope = dialog(view);
  expect(
    scope
      .getByRole("button", { name: "Try refund_invoice" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(scope.getByRole("button", { name: "Try list_invoices" }));
  change(scope, "list_invoices input (JSON)", '{ "limit": 3 }');
  fireEvent.click(scope.getByRole("button", { name: "Call list_invoices" }));
  await waitFor(() => {
    expect(scope.getByRole("status", { name: "Result" }).textContent).toContain(
      "3 invoices",
    );
  });
  expect(apiState.calls.find((call) => call.route === "callHttp")).toEqual({
    route: "callHttp",
    name: "acme",
    body: { tool: "list_invoices", input: { limit: 3 } },
  });
  fireEvent.click(scope.getByRole("button", { name: "Call list_invoices" }));
  await waitFor(() => {
    expect(
      scope.getByRole("status", { name: "Error result" }).textContent,
    ).toContain("HTTP 404");
  });
  fireEvent.click(scope.getByRole("button", { name: "Call list_invoices" }));
  await waitFor(() => {
    expect(scope.getByText("limit must be a number")).toBeTruthy();
  });
});

test("a rejected key shows in the list and the details", () => {
  const rejected = acme({ keyRejectedAt: "2026-12-20T10:00:00.000Z" });
  const list = renderConnections("", { mcpConnections: [rejected] });
  expect(list.getByText("Key rejected")).toBeTruthy();
  cleanup();
  const view = renderConnections(`service=custom-${rejected.id}`, {
    mcpConnections: [rejected],
  });
  expect(dialog(view).getByText(/Acme rejected the key/)).toBeTruthy();
});
