/**
 * The setup page (setups-and-library decision 29): what a setup owns, its
 * history, and Reconfigure, Upgrade, View as code and Uninstall.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { SetupContract } from "@scarn/api/frontend-contracts";
import { libraryCatalog } from "@scarn/sdk/library";
import { libraryEntryToContract } from "@scarn/core/pipeline-definitions/library/application/library-entry-contract-mapper";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom({
  url: "https://app.scarn.io/",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
});

const PROJECT_ID = "019e9a92-b432-73e8-9341-3519156fa000";
const SETUP_ID = "019e9a92-b432-73e8-9341-3519156fa701";
const PIPELINE_ID = "019e9a92-b432-73e8-9341-3519156fa801";
const { shipIt } = await import("@/components/pipelines/pipeline-page-tabs-fixtures");

const librarySetup = (
  overrides: Partial<Extract<SetupContract, { kind: "library" }>> = {},
): SetupContract =>
  ({
    id: SETUP_ID,
    projectId: PROJECT_ID,
    key: "bug-repro",
    conversationId: null,
    state: "graduating",
    createdByUserId: null,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    upgradeAvailable: false,
    kind: "library",
    entryRef: "scarn/bug-repro",
    versionSpec: "1.4.2",
    resolvedVersion: "1.4.2",
    options: { label: "bug" },
    keys: [
      {
        definitionKind: "step",
        key: "bug-repro-run",
        ownedSince: "2026-11-01T00:00:00.000Z",
        ownedUntil: null,
      },
      {
        definitionKind: "pipeline",
        key: "bug-repro",
        ownedSince: "2026-11-01T00:00:00.000Z",
        ownedUntil: null,
      },
      {
        definitionKind: "automation",
        key: "bug-repro-on-label",
        ownedSince: "2026-11-01T00:00:00.000Z",
        ownedUntil: "2026-11-05T00:00:00.000Z",
      },
    ],
    ...overrides,
  }) as SetupContract;

const OPTIONS_SCHEMA = {
  type: "object",
  properties: { label: { type: "string", title: "Label" } },
};

const ok = (data: object | null) => ({ data, error: null, status: 200 });
const problem = (status: number, code: string, meta: Record<string, unknown>) => ({
  data: null,
  status,
  error: {
    status,
    value: { status, code, detail: `${code} happened`, meta },
  },
});

const state = {
  setup: librarySetup(),
  reconfigures: [] as object[],
  reconfigureResult: null as null | ReturnType<typeof problem>,
  upgrades: 0,
  deletes: 0,
  pushed: [] as string[],
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        library: {
          get: () =>
            Promise.resolve(
              ok(
                libraryCatalog.map((entry) => {
                  const contract = libraryEntryToContract(entry);
                  return contract.ref === "scarn/bug-repro"
                    ? { ...contract, optionsSchema: OPTIONS_SCHEMA }
                    : contract;
                }),
              ),
            ),
        },
        "pipeline-definitions": {
          get: () =>
            Promise.resolve(
              ok([{ ...shipIt, id: PIPELINE_ID, key: "bug-repro", setup: null }]),
            ),
        },
        setups: Object.assign(
          () => ({
            code: {
              get: () =>
                Promise.resolve(
                  ok({
                    files: [
                      { path: "bug-repro.ts", contents: "export default 1;" },
                    ],
                  }),
                ),
            },
            reconfigure: {
              post: (body: object) => {
                state.reconfigures.push(body);
                return Promise.resolve(
                  state.reconfigureResult ?? ok({ setup: state.setup }),
                );
              },
            },
            upgrade: {
              post: () => {
                state.upgrades += 1;
                return Promise.resolve(
                  ok({ setup: { ...state.setup, upgradeAvailable: false } }),
                );
              },
            },
            delete: () => {
              state.deletes += 1;
              return Promise.resolve(ok({ setup: state.setup, archived: [] }));
            },
          }),
          {
            "by-key": () => ({
              get: () => Promise.resolve(ok(state.setup)),
            }),
          },
        ),
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
    },
    replace: () => {},
    refresh: () => {},
  }),
  usePathname: () => "/alice/demo/pipelines/setups/bug-repro",
  useSearchParams: () => new URLSearchParams(),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } = await import("@/components/project-route-context");
const { SetupPage } = await import("./setup-page");

const renderPage = (permissions: string[] = ["pipelines:write"]) =>
  render(
    <ProjectRouteProvider
      username="alice"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <SetupPage projectId={PROJECT_ID} setupKey="bug-repro" />
    </ProjectRouteProvider>,
  );

describe("the setup page", () => {
  beforeEach(() => {
    state.setup = librarySetup();
    state.reconfigures = [];
    state.reconfigureResult = null;
    state.upgrades = 0;
    state.deletes = 0;
    state.pushed = [];
  });
  afterEach(() => {
    cleanup();
  });

  test("shows what it owns, grouped by kind, and every key's history", async () => {
    const view = renderPage();
    await view.findByRole("heading", { name: "bug-repro" });

    expect(view.getByText("Graduating")).toBeTruthy();
    expect(view.getByText("scarn/bug-repro @ 1.4.2")).toBeTruthy();
    const owns = within(view.getByRole("region", { name: "What it owns" }));
    expect(owns.getByRole("list", { name: "Steps" }).textContent).toContain(
      "bug-repro-run",
    );
    expect(owns.getByRole("list", { name: "Pipelines" }).textContent).toContain(
      "bug-repro",
    );
    expect(owns.queryByRole("list", { name: "Automations" })).toBeNull();
    const history = view.getByRole("list", { name: "History" }).textContent;
    expect(history).toContain("bug-repro-on-label");
    expect(history).toContain("now in git");
    expect(
      view.getByRole("link", { name: "← Pipelines" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines");
    expect(view.queryByRole("button", { name: "Customize" })).toBeNull();
  });

  test("links an owned pipeline to it on the Pipelines page", async () => {
    const view = renderPage();
    const link = await view.findByRole("link", { name: "bug-repro" });
    expect(link.getAttribute("href")).toBe(
      `/alice/demo/pipelines?pipelineDefinitionId=${PIPELINE_ID}`,
    );
  });

  test("Reconfigure posts the options and lists the dependents it would break", async () => {
    state.setup = librarySetup({ state: "active" });
    state.reconfigureResult = problem(409, "SETUP_REBUILD_BREAKS_DEPENDENTS", {
      dependents: [
        {
          definitionKind: "pipeline",
          key: "ship-it",
          uses: { definitionKind: "step", key: "bug-repro-run" },
          owner: { kind: "git" },
          reason: "schemaChanged",
        },
      ],
    });
    const view = renderPage();
    fireEvent.click(await view.findByRole("button", { name: "Reconfigure" }));
    const label = await view.findByLabelText("Label");
    fireEvent.change(label, { target: { value: "defect" } });
    fireEvent.click(
      within(view.getByRole("form", { name: "Options" })).getByRole("button", {
        name: "Reconfigure",
      }),
    );

    const alert = await view.findByRole("alert");
    expect(state.reconfigures).toEqual([{ options: { label: "defect" } }]);
    expect(alert.textContent).toContain("SETUP_REBUILD_BREAKS_DEPENDENTS happened");
    expect(alert.textContent).toContain(
      "pipeline ship-it (in git) uses step bug-repro-run",
    );
  });

  test("Upgrade shows only when one is available", async () => {
    const without = renderPage();
    await without.findByRole("heading", { name: "bug-repro" });
    expect(without.queryByRole("button", { name: "Upgrade" })).toBeNull();
    cleanup();

    state.setup = librarySetup({ state: "active", upgradeAvailable: true });
    const view = renderPage();
    fireEvent.click(await view.findByRole("button", { name: "Upgrade" }));
    await waitFor(() => {
      expect(state.upgrades).toBe(1);
    });
    await waitFor(() => {
      expect(view.queryByRole("button", { name: "Upgrade" })).toBeNull();
    });
  });

  test("Uninstall asks first, then deletes and goes back to Pipelines", async () => {
    const view = renderPage();
    fireEvent.click(await view.findByRole("button", { name: "Uninstall" }));
    const dialog = within(await view.findByRole("dialog"));
    expect(state.deletes).toBe(0);
    fireEvent.click(dialog.getByRole("button", { name: "Uninstall" }));

    await waitFor(() => {
      expect(state.pushed).toEqual(["/alice/demo/pipelines"]);
    });
    expect(state.deletes).toBe(1);
  });

  test("View as code lists the files with a Copy button each", async () => {
    const written: string[] = [];
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    const view = renderPage();
    fireEvent.click(await view.findByRole("button", { name: "View as code" }));
    const file = await view.findByRole("region", { name: "bug-repro.ts" });
    expect(file.textContent).toContain("export default 1;");
    fireEvent.click(
      within(file).getByRole("button", { name: "Copy bug-repro.ts" }),
    );
    await waitFor(() => {
      expect(written).toEqual(["export default 1;"]);
    });
  });

  test("without pipelines:write, only View as code shows", async () => {
    state.setup = librarySetup({ state: "active", upgradeAvailable: true });
    const view = renderPage([]);
    await view.findByRole("heading", { name: "bug-repro" });
    expect(view.getByRole("button", { name: "View as code" })).toBeTruthy();
    for (const name of ["Reconfigure", "Upgrade", "Uninstall"]) {
      expect(view.queryByRole("button", { name })).toBeNull();
    }
  });
});
