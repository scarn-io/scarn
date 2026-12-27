import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  apiState,
  cleanup,
  dialog,
  fireEvent,
  problem,
  resetHarness,
  waitFor,
  within,
} from "../project-mcp-connections-panel-test-support";
import { renderConnections } from "./key-parity-test-support";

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

const LONG = "Lists the pets in the store, newest first, with their names.";

const petstore = (overrides: Record<string, unknown> = {}) => ({
  openapi: "3.0.3",
  info: { title: "Pets", version: "1" },
  servers: [{ url: "https://api.pets.example/v1" }],
  components: {
    securitySchemes: {
      apiKey: { type: "apiKey", in: "header", name: "X-Api-Key" },
    },
  },
  paths: {
    "/pets": {
      get: { operationId: "listPets", summary: LONG, tags: ["pets"] },
      post: {
        operationId: "uploadPet",
        summary: "Short",
        tags: ["pets"],
        requestBody: {
          content: { "multipart/form-data": { schema: { type: "object" } } },
        },
      },
    },
    "/pets/{id}/callbacks": {
      get: {
        operationId: "getPet",
        summary: "Gets one pet by its id, with its owner and tags.",
        tags: ["pets"],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        callbacks: { done: {} },
      },
    },
  },
  ...overrides,
});

const bigSpec = () => {
  const paths: Record<string, unknown> = {};
  for (const tag of ["billing", "users", "admin"]) {
    for (let index = 0; index < 20; index += 1) {
      paths[`/${tag}/item${String(index)}`] = {
        get: {
          operationId: `${tag}Item${String(index)}`,
          summary: `Gets the ${tag} item number ${String(index)} with its details.`,
          tags: [tag],
        },
      };
    }
  }
  return {
    openapi: "3.1.0",
    info: { title: "Big", version: "1" },
    servers: [{ url: "https://api.big.example" }],
    paths,
  };
};

const openNew = async () => {
  const view = renderConnections("service=custom");
  fireEvent.click(dialog(view).getByRole("button", { name: "HTTP API" }));
  await waitFor(() => {
    expect(apiState.calls.some((call) => call.route === "secrets")).toBe(true);
  });
  fireEvent.click(
    dialog(view).getByRole("button", { name: "Import from OpenAPI" }),
  );
  return view;
};

const panel = (view: Awaited<ReturnType<typeof openNew>>) =>
  within(dialog(view).getByRole("region", { name: "Import from OpenAPI" }));

const upload = (
  view: Awaited<ReturnType<typeof openNew>>,
  content: string,
  name = "openapi.json",
) => {
  const file = new File([content], name, { type: "application/json" });
  fireEvent.change(panel(view).getByLabelText("Spec file"), {
    target: { files: [file] },
  });
};

const operationNames = (view: Awaited<ReturnType<typeof openNew>>) =>
  within(dialog(view).getByRole("table", { name: "Operations list" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent);

test("an uploaded spec is reviewed, then replaces the operations and fills the base URL", async () => {
  const view = await openNew();
  upload(view, JSON.stringify(petstore()));
  const review = await waitFor(() =>
    within(dialog(view).getByRole("region", { name: "Import review" })),
  );
  expect(review.getByText(/3 operations from/)).toBeTruthy();
  const left = within(review.getByRole("list", { name: "Left out" }));
  expect(left.getByText(/Request body/)).toBeTruthy();
  expect(left.getByText(/Callback/)).toBeTruthy();
  const warnings = within(review.getByRole("list", { name: "Warnings" }));
  expect(
    warnings.getByText(/upload_pet: the spec.s description is short/),
  ).toBeTruthy();
  expect(review.getByText("apiKey")).toBeTruthy();

  fireEvent.click(review.getByRole("button", { name: "Use these operations" }));

  await waitFor(() => {
    expect(dialog(view).getByText(/Replaced the operations with/)).toBeTruthy();
  });
  expect(dialog(view).getByLabelText<HTMLInputElement>("Base URL").value).toBe(
    "https://api.pets.example/v1",
  );
  const rows = operationNames(view);
  expect(rows.some((row) => row.includes("list_pets"))).toBe(true);
  expect(rows.some((row) => row.includes("get_pet"))).toBe(true);
  const headers = within(dialog(view).getByRole("group", { name: "Headers" }));
  expect(headers.getByLabelText<HTMLInputElement>("Header").value).toBe(
    "X-Api-Key",
  );
  expect(headers.getByLabelText<HTMLInputElement>("Value template").value).toBe(
    "{key}",
  );
});

test("the auth suggestion can be left off the key", async () => {
  const view = await openNew();
  upload(view, JSON.stringify(petstore()));
  const review = await waitFor(() =>
    within(dialog(view).getByRole("region", { name: "Import review" })),
  );
  fireEvent.click(review.getByLabelText(/Use apiKey for the key/));
  fireEvent.click(review.getByRole("button", { name: "Use these operations" }));
  await waitFor(() => {
    expect(dialog(view).getByText(/Replaced the operations/)).toBeTruthy();
  });
  const headers = within(dialog(view).getByRole("group", { name: "Headers" }));
  expect(headers.getByLabelText<HTMLInputElement>("Header").value).toBe(
    "Authorization",
  );
});

test("an OAuth 2 authorization code suggestion switches the form to OAuth 2", async () => {
  const view = await openNew();
  upload(
    view,
    JSON.stringify(
      petstore({
        components: {
          securitySchemes: {
            oauth: {
              type: "oauth2",
              flows: {
                authorizationCode: {
                  authorizationUrl: "https://auth.pets.example/authorize",
                  tokenUrl: "https://auth.pets.example/token",
                  scopes: { "pets:read": "Read pets", "pets:write": "Write" },
                },
              },
            },
          },
        },
      }),
    ),
  );
  const review = await waitFor(() =>
    within(dialog(view).getByRole("region", { name: "Import review" })),
  );
  expect(review.getByLabelText(/Sign in with oauth \(OAuth 2/)).toBeTruthy();
  fireEvent.click(review.getByRole("button", { name: "Use these operations" }));
  await waitFor(() => {
    expect(dialog(view).getByText(/Replaced the operations/)).toBeTruthy();
  });
  const oauth = within(
    dialog(view).getByRole("group", { name: "OAuth 2 settings" }),
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Authorize URL").value).toBe(
    "https://auth.pets.example/authorize",
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Token URL").value).toBe(
    "https://auth.pets.example/token",
  );
  expect(oauth.getByLabelText<HTMLInputElement>("Scopes").value).toBe(
    "pets:read pets:write",
  );
  expect(dialog(view).queryByRole("group", { name: "Headers" })).toBeNull();
});

test("a YAML spec is read too", async () => {
  const view = await openNew();
  upload(
    view,
    [
      "openapi: 3.0.3",
      "info: { title: Pets, version: '1' }",
      "servers: [{ url: 'https://api.pets.example' }]",
      "paths:",
      "  /pets:",
      "    get:",
      "      operationId: listPets",
      `      summary: ${LONG}`,
    ].join("\n"),
    "openapi.yaml",
  );
  await waitFor(() => {
    expect(dialog(view).getByText(/1 operation from/)).toBeTruthy();
  });
});

test("a spec with more than 40 operations asks for tags, then imports the chosen ones", async () => {
  const view = await openNew();
  upload(view, JSON.stringify(bigSpec()));
  const picker = await waitFor(() =>
    within(dialog(view).getByRole("group", { name: "Operations to import" })),
  );
  expect(panel(view).getByText(/The spec has 60 operations/)).toBeTruthy();
  expect(picker.getByText(/0 operations chosen/)).toBeTruthy();

  fireEvent.click(picker.getByLabelText("billing (20)"));
  expect(picker.getByText(/20 operations chosen/)).toBeTruthy();
  fireEvent.click(
    picker.getByRole("button", { name: "Show operations in users" }),
  );
  fireEvent.click(picker.getByLabelText(/GET \/users\/item3/));
  expect(picker.getByText(/21 operations chosen/)).toBeTruthy();
  fireEvent.click(
    picker.getByRole("button", { name: "Import chosen operations" }),
  );

  const review = await waitFor(() =>
    within(dialog(view).getByRole("region", { name: "Import review" })),
  );
  expect(review.getByText(/21 operations from/)).toBeTruthy();
  fireEvent.click(review.getByRole("button", { name: "Use these operations" }));
  await waitFor(() => {
    expect(operationNames(view)).toHaveLength(21);
  });
});

test("a spec without an https server asks for one", async () => {
  const view = await openNew();
  upload(
    view,
    JSON.stringify(petstore({ servers: [{ url: "http://localhost:8080" }] })),
  );
  await waitFor(() => {
    expect(panel(view).getByText(/lists no public https server/)).toBeTruthy();
  });
  fireEvent.change(panel(view).getByLabelText("Or the API's base URL"), {
    target: { value: "https://api.pets.example/v2" },
  });
  fireEvent.click(panel(view).getByRole("button", { name: "Use" }));
  await waitFor(() => {
    expect(
      dialog(view).getByText("https://api.pets.example/v2", {
        selector: "code",
      }),
    ).toBeTruthy();
  });
});

test("a Swagger 2 spec says to convert it", async () => {
  const view = await openNew();
  upload(view, JSON.stringify({ swagger: "2.0", info: {}, paths: {} }));
  await waitFor(() => {
    expect(panel(view).getByText(/This is a Swagger 2.0 spec/)).toBeTruthy();
  });
});

test("a spec at a URL is fetched through Scarn", async () => {
  apiState.openApiFetchResult = {
    data: {
      url: "https://api.pets.example/openapi.json",
      text: JSON.stringify(petstore()),
    },
    error: null,
  };
  const view = await openNew();
  fireEvent.change(panel(view).getByLabelText("Spec URL"), {
    target: { value: "https://api.pets.example/openapi.json" },
  });
  fireEvent.click(panel(view).getByRole("button", { name: "Fetch" }));
  await waitFor(() => {
    expect(dialog(view).getByText(/3 operations from/)).toBeTruthy();
  });
  expect(apiState.calls.find((call) => call.route === "openApiFetch")).toEqual({
    route: "openApiFetch",
    body: { url: "https://api.pets.example/openapi.json" },
  });
});

test("a URL the server refuses shows its message", async () => {
  apiState.openApiFetchResult = {
    data: null,
    error: problem(
      422,
      "OPENAPI_SPEC_URL_INVALID",
      "The spec URL must point at a public host.",
    ),
  };
  const view = await openNew();
  fireEvent.change(panel(view).getByLabelText("Spec URL"), {
    target: { value: "https://10.0.0.1/openapi.json" },
  });
  fireEvent.click(panel(view).getByRole("button", { name: "Fetch" }));
  await waitFor(() => {
    expect(
      panel(view).getByText("The spec URL must point at a public host."),
    ).toBeTruthy();
  });
});
