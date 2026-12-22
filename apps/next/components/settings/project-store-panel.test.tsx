import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type AnyJsonValue,
  type StoreEntryContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

installDom();
Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

type ApiResult = { data: unknown; error: unknown };
type PutBody = { value: AnyJsonValue; ifVersion?: number };
type CallOptions = { query: Record<string, string | number> };

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const ADA_ID = "0198f2c4-0000-7000-8000-0000000000aa";
const RUN_ID = "0198f2c4-0000-7000-8000-0000000000bb";

const apiState = {
  getResult: { data: null, error: null } as ApiResult,
  putResult: { data: null, error: null } as ApiResult,
  deleteResult: { data: null, error: null } as ApiResult,
  listResult: { data: null, error: null } as ApiResult,
  getCalls: [] as { namespace: string; key: string }[],
  putCalls: [] as { namespace: string; key: string; body: PutBody }[],
  deleteCalls: [] as {
    namespace: string;
    key: string;
    options: CallOptions;
  }[],
  listCalls: [] as CallOptions[],
};

const routerState = { pushed: [] as string[], refreshes: 0 };

void mock.module("next/navigation", () => ({
  usePathname: () => "/tester/demo/settings/store",
  useRouter: () => ({
    push: (href: string) => {
      routerState.pushed.push(href);
    },
    refresh: () => {
      routerState.refreshes += 1;
    },
  }),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        store: Object.assign(
          ({ namespace }: { namespace: string }) =>
            ({ key }: { key: string }) => ({
              get: () => {
                apiState.getCalls.push({ namespace, key });
                return Promise.resolve(apiState.getResult);
              },
              put: (body: PutBody) => {
                apiState.putCalls.push({ namespace, key, body });
                return Promise.resolve(apiState.putResult);
              },
              delete: (_body: undefined, options: CallOptions) => {
                apiState.deleteCalls.push({ namespace, key, options });
                return Promise.resolve(apiState.deleteResult);
              },
            }),
          {
            get: (options: CallOptions) => {
              apiState.listCalls.push(options);
              return Promise.resolve(apiState.listResult);
            },
          },
        ),
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectStorePanel } = await import("./project-store-panel");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const buildEntry = (
  overrides: Partial<StoreEntryContract> = {},
): StoreEntryContract => ({
  namespace: "digest",
  key: "last-sent",
  value: { at: "2026-12-01" },
  version: 3,
  sizeBytes: 19,
  expiresAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  updatedByUserId: parseUuidV7(ADA_ID),
  updatedByTaskRunId: null,
  ...overrides,
});

const NAMESPACES = [
  { namespace: "digest", entries: 2, bytes: 40 },
  { namespace: "sync", entries: 1, bytes: 10 },
];

const WRITER = ["store:read", "store:write"];

const renderPanel = ({
  entries = [buildEntry()],
  permissions = WRITER,
  namespaces = NAMESPACES,
  nextAfter = null,
}: {
  entries?: StoreEntryContract[];
  permissions?: string[];
  namespaces?: typeof NAMESPACES;
  nextAfter?: string | null;
} = {}) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <ProjectStorePanel
        projectId={PROJECT_ID}
        namespaces={namespaces}
        namespace={namespaces[0]?.namespace ?? null}
        initialEntries={entries}
        initialNextAfter={nextAfter}
        writers={{ [ADA_ID]: "ada" }}
      />
    </ProjectRouteProvider>,
  );

const dialog = (view: ReturnType<typeof render>) =>
  within(view.getByRole("dialog"));

const setValue = (view: ReturnType<typeof render>, text: string) => {
  fireEvent.change(dialog(view).getByLabelText("Value (JSON)"), {
    target: { value: text },
  });
};

const problem = (
  status: number,
  body: Record<string, unknown>,
): { status: number; value: Record<string, unknown> } => ({
  status,
  value: { status, ...body },
});

describe("ProjectStorePanel", () => {
  beforeEach(() => {
    apiState.getResult = { data: null, error: null };
    apiState.putResult = { data: null, error: null };
    apiState.deleteResult = { data: null, error: null };
    apiState.listResult = { data: null, error: null };
    apiState.getCalls.length = 0;
    apiState.putCalls.length = 0;
    apiState.deleteCalls.length = 0;
    apiState.listCalls.length = 0;
    routerState.pushed.length = 0;
    routerState.refreshes = 0;
  });

  afterEach(() => {
    cleanup();
  });

  test("explains the store when the project has none", () => {
    const view = renderPanel({ namespaces: [], entries: [] });

    expect(view.getByText("Nothing stored yet")).toBeTruthy();
    expect(view.getByText("ctx.store")).toBeTruthy();
    expect(view.queryByRole("table")).toBeNull();
  });

  test("lists entries with version and who wrote them", () => {
    const view = renderPanel({
      entries: [
        buildEntry(),
        buildEntry({
          key: "cursor/github",
          version: 7,
          updatedByUserId: null,
          updatedByTaskRunId: parseUuidV7(RUN_ID),
        }),
      ],
    });

    const mine = within(view.getByRole("row", { name: "Entry last-sent" }));
    expect(mine.getByText('{"at":"2026-12-01"}')).toBeTruthy();
    expect(mine.getByText("3")).toBeTruthy();
    expect(mine.getByText(/ada,/)).toBeTruthy();

    const run = within(view.getByRole("row", { name: "Entry cursor/github" }));
    expect(run.getByText("7")).toBeTruthy();
    expect(run.getByText(/a Task run,/)).toBeTruthy();
  });

  test("switching namespace puts it in the URL", () => {
    const view = renderPanel();

    fireEvent.mouseDown(view.getByRole("combobox", { name: "Namespace" }));
    fireEvent.click(view.getByRole("option", { name: "sync (1)" }));

    expect(routerState.pushed).toEqual([
      "/tester/demo/settings/store?namespace=sync",
    ]);
  });

  test("saves edited JSON with the version shown as ifVersion", async () => {
    apiState.putResult = {
      data: buildEntry({ value: { at: "2026-12-02" }, version: 4 }),
      error: null,
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, '{"at":"2026-12-02"}');
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(view.getByText("Saved last-sent (version 4).")).toBeTruthy();
    });
    expect(apiState.putCalls).toEqual([
      {
        namespace: "digest",
        key: "last-sent",
        body: { value: { at: "2026-12-02" }, ifVersion: 3 },
      },
    ]);
    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    const row = within(view.getByRole("row", { name: "Entry last-sent" }));
    expect(row.getByText("4")).toBeTruthy();
  });

  test("won't save text that isn't JSON", () => {
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, "{nope");

    expect(dialog(view).getByText("Not valid JSON.")).toBeTruthy();
    const save = dialog(view).getByRole("button", { name: "Save" });
    expect(save.hasAttribute("disabled")).toBe(true);
  });

  test("a version conflict explains it and shows the latest version", async () => {
    apiState.putResult = {
      data: null,
      error: problem(409, {
        code: "STORE_VERSION_CONFLICT",
        detail: "refused",
        failures: [{ key: "last-sent", code: "STORE_VERSION_CONFLICT" }],
      }),
    };
    apiState.getResult = {
      data: buildEntry({ value: { at: "2026-12-05" }, version: 5 }),
      error: null,
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, '{"at":"2026-12-02"}');
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        within(
          view.getByRole("row", { name: "Entry last-sent", hidden: true }),
        ).getByText("5"),
      ).toBeTruthy();
    });
    expect(
      dialog(view).getByText(/This entry changed since you opened it/),
    ).toBeTruthy();
    expect(apiState.getCalls).toEqual([
      { namespace: "digest", key: "last-sent" },
    ]);
    expect(
      dialog(view).getByDisplayValue(/2026-12-05/, { exact: false }),
    ).toBeTruthy();
  });

  test("a full project shows its entry count and limit", async () => {
    apiState.putResult = {
      data: null,
      error: problem(409, {
        code: "STORE_PROJECT_FULL",
        detail: "full",
        meta: { current: 10_000, limit: 10_000 },
      }),
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, "1");
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        dialog(view).getByText(
          `This project's store is full (${(10_000).toLocaleString()} of ${(10_000).toLocaleString()} entries). Delete entries you no longer need, or upgrade your plan.`,
        ),
      ).toBeTruthy();
    });
  });

  test("an org out of storage shows bytes used and the cap", async () => {
    apiState.putResult = {
      data: null,
      error: problem(402, {
        code: "USAGE_LIMIT_EXCEEDED_STORAGE",
        detail: "Usage limit exceeded for storage",
        meta: { current: 1024 ** 3, limit: 1024 ** 3 },
      }),
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, "1");
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        dialog(view).getByText(
          /out of storage \(1\.00 GiB of 1\.00 GiB used\)/,
        ),
      ).toBeTruthy();
    });
  });

  test("a refused value names why", async () => {
    apiState.putResult = {
      data: null,
      error: problem(422, {
        code: "STORE_VALUE_LOOKS_LIKE_SECRET",
        detail: "refused",
        failures: [{ key: "last-sent", code: "STORE_VALUE_LOOKS_LIKE_SECRET" }],
      }),
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Edit last-sent" }));
    setValue(view, '"sk-abc"');
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(dialog(view).getByText(/looks like a credential/)).toBeTruthy();
    });
  });

  test("deletes with the version shown as ifVersion", async () => {
    apiState.deleteResult = {
      data: {
        written: [],
        deleted: ["last-sent"],
        delta: { entries: -1, bytes: -19 },
      },
      error: null,
    };
    const view = renderPanel();

    fireEvent.click(view.getByRole("button", { name: "Delete last-sent" }));
    fireEvent.click(dialog(view).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(view.getByText("Deleted last-sent.")).toBeTruthy();
    });
    expect(apiState.deleteCalls).toEqual([
      {
        namespace: "digest",
        key: "last-sent",
        options: { query: { ifVersion: 3 } },
      },
    ]);
    expect(view.queryByRole("row", { name: "Entry last-sent" })).toBeNull();
  });

  test("without store:write entries open read-only and can't be deleted", () => {
    const view = renderPanel({ permissions: ["store:read"] });

    expect(view.queryByRole("button", { name: "Delete last-sent" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "View last-sent" }));

    expect(dialog(view).queryByRole("button", { name: "Save" })).toBeNull();
    expect(dialog(view).getByRole("button", { name: "Close" })).toBeTruthy();
    const field = dialog(view).getByLabelText("Value (JSON)");
    expect(field.hasAttribute("readonly")).toBe(true);
  });

  test("loads the next page after the last key", async () => {
    apiState.listResult = {
      data: { items: [buildEntry({ key: "zeta" })], nextAfter: null },
      error: null,
    };
    const view = renderPanel({ nextAfter: "last-sent" });

    fireEvent.click(view.getByRole("button", { name: "Load more" }));

    await waitFor(() => {
      expect(view.getByRole("row", { name: "Entry zeta" })).toBeTruthy();
    });
    expect(apiState.listCalls).toEqual([
      { query: { namespace: "digest", after: "last-sent" } },
    ]);
    expect(view.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});
