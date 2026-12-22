import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type FilesSearchHitContract,
  type ProjectFolderEntryContract,
  type RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

installDom();

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const ADA_ID = "0198f2c4-0000-7000-8000-0000000000aa";
const GRAPH_ID = "0198f2c4-0000-7000-8000-0000000000a1";
const RUN_ID = "0198f2c4-0000-7000-8000-0000000000b2";
const ARTIFACT_ID = "0198f2c4-0000-7000-8000-0000000000c3";
const FILE_ID = "0198f2c4-0000-7000-8000-0000000000d4";
const BASE = "/tester/demo/settings/files";

const routerState = { pushed: [] as string[] };

void mock.module("next/navigation", () => ({
  usePathname: () => BASE,
  useRouter: () => ({
    push: (href: string) => {
      routerState.pushed.push(href);
    },
    refresh: () => {},
  }),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({ api: { projects: () => ({}) } }),
}));

const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { FilesBrowser } = await import("./files-browser");
const { parseFilesView } = await import("./files-location");

type Listing = Parameters<typeof FilesBrowser>[0]["listing"];

const folder: ProjectFolderEntryContract = {
  type: "folder",
  name: "reports",
  path: "/reports",
  updatedAt: "2026-12-01T10:00:00.000Z",
  fileCount: 3,
  sizeBytes: 2048,
};

const file: ProjectFolderEntryContract = {
  type: "file",
  id: parseUuidV7(FILE_ID),
  path: "/accounts.json",
  name: "accounts.json",
  revision: 2,
  sizeBytes: 512,
  contentType: "application/json",
  kind: "generic",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  updatedByUserId: parseUuidV7(ADA_ID),
  updatedByTaskRunId: null,
};

const output = (
  overrides: Partial<Extract<RunOutputsEntryContract, { type: "output" }>>,
): RunOutputsEntryContract => ({
  type: "output",
  name: "trace.zip",
  path: "/trace.zip",
  artifactId: parseUuidV7(ARTIFACT_ID),
  taskRunId: parseUuidV7(RUN_ID),
  relativeStorePath: "trace.zip",
  sizeBytes: 4096,
  contentType: "application/zip",
  kind: "playwright-trace",
  createdAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
  expiresAt: new Date(Date.now() + 20.5 * 86_400_000).toISOString(),
  expired: false,
  bundle: null,
  ...overrides,
});

const projectListing = (
  items: ProjectFolderEntryContract[],
  runsUpdatedAt: string | null = null,
): Listing => ({
  area: "project",
  page: { items, nextAfter: null },
  runsUpdatedAt,
});

const searchListing = (items: FilesSearchHitContract[]): Listing => ({
  area: "search",
  page: { items, nextAfter: null },
  labels: {},
});

const renderBrowser = (
  params: Record<string, string>,
  listing: Listing,
  usage: Parameters<typeof FilesBrowser>[0]["usage"] = null,
) =>
  render(
    <FilesBrowser
      projectId={PROJECT_ID}
      view={parseFilesView(params)}
      listing={listing}
      usage={usage}
      writers={{ [ADA_ID]: "ada" }}
    />,
  );

const rowNames = (view: ReturnType<typeof render>) =>
  view
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.getAttribute("aria-label"));

describe("FilesBrowser", () => {
  beforeEach(() => {
    routerState.pushed.length = 0;
  });

  afterEach(cleanup);

  test("an empty project shows runs and explains uploading", () => {
    const view = renderBrowser({}, projectListing([]));

    expect(rowNames(view)).toEqual(["runs"]);
    expect(view.getByText("No files yet")).toBeTruthy();
    expect(view.getByText(/scarn files put/)).toBeTruthy();
  });

  test("lists runs first, then folders, then files, with their columns", () => {
    const view = renderBrowser(
      {},
      projectListing([folder, file], "2026-12-03T00:00:00.000Z"),
    );

    expect(rowNames(view)).toEqual(["runs", "reports", "accounts.json"]);
    const reports = within(view.getByRole("row", { name: "reports" }));
    expect(reports.getByText("2.0 KiB · 3 files")).toBeTruthy();
    expect(
      reports.getByRole("link", { name: "reports" }).getAttribute("href"),
    ).toBe(`${BASE}?path=%2Freports`);
    const accounts = within(view.getByRole("row", { name: "accounts.json" }));
    expect(accounts.getByText("ada")).toBeTruthy();
    expect(accounts.getByText("512 B")).toBeTruthy();
    expect(view.getByRole("link", { name: "runs" }).getAttribute("href")).toBe(
      `${BASE}?path=%2Fruns`,
    );
  });

  test("renders a folder's last modified, with the exact time on hover", () => {
    const view = renderBrowser(
      {},
      projectListing([
        {
          ...folder,
          updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
        },
      ]),
    );

    const cells = within(
      view.getByRole("row", { name: "reports" }),
    ).getAllByRole("cell");
    expect(cells[1]?.textContent).toBe("3 hours ago");
  });

  test("hides Kind and Modified by below md", () => {
    const view = renderBrowser({}, projectListing([file]));

    const hidden = [
      ...view.container.querySelectorAll('[data-hide-below="md"]'),
    ];
    expect(
      hidden
        .filter((cell) => cell.tagName === "TH")
        .map((cell) => cell.textContent),
    ).toEqual(["Kind", "Modified by"]);
    expect(hidden.length).toBe(2 * 3);
    const visibleHeaders = [...view.container.querySelectorAll("th")]
      .filter((cell) => !cell.hasAttribute("data-hide-below"))
      .map((cell) => cell.textContent);
    expect(visibleHeaders).toEqual(["Name", "Last modified", "Size"]);
  });

  test("sort headers update the URL and keep the filters", () => {
    const view = renderBrowser(
      { path: "/reports", kind: "image" },
      projectListing([folder]),
    );

    fireEvent.click(view.getByRole("button", { name: "Last modified" }));
    fireEvent.click(view.getByRole("button", { name: "Name" }));

    expect(routerState.pushed).toEqual([
      `${BASE}?path=%2Freports&sort=modified&kind=image`,
      `${BASE}?path=%2Freports&kind=image`,
    ]);
  });

  test("inside /runs, sorting by name is kept in the URL", () => {
    const view = renderBrowser(
      { path: "/runs" },
      {
        area: "runs",
        page: {
          items: [
            {
              type: "other",
              name: "Other",
              updatedAt: "2026-12-01T00:00:00.000Z",
              outputCount: 2,
            },
          ],
          nextAfter: null,
        },
        labels: {},
      },
    );

    fireEvent.click(view.getByRole("button", { name: "Name" }));

    expect(routerState.pushed).toEqual([`${BASE}?path=%2Fruns&sort=name`]);
    expect(view.getByRole("link", { name: "Other" }).getAttribute("href")).toBe(
      `${BASE}?path=%2Fruns&pipeline=other`,
    );
  });

  test("an empty /runs level says so", () => {
    const view = renderBrowser(
      { path: "/runs" },
      { area: "runs", page: { items: [], nextAfter: null }, labels: {} },
    );

    expect(view.getByText("No outputs here")).toBeTruthy();
  });

  test("breadcrumb links each folder above the current one", () => {
    const view = renderBrowser(
      { path: "/runs", pipeline: GRAPH_ID, run: RUN_ID, sort: "name" },
      {
        area: "runs",
        page: { items: [], nextAfter: null },
        labels: { pipeline: "nightly-e2e", run: "2026-12-01 09:00 · 00b2" },
      },
    );

    const crumbs = within(view.getByRole("navigation", { name: "Folder" }));
    expect(
      crumbs
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Files", BASE],
      ["runs", `${BASE}?path=%2Fruns&sort=name`],
      ["nightly-e2e", `${BASE}?path=%2Fruns&pipeline=${GRAPH_ID}&sort=name`],
    ]);
    expect(
      crumbs.getByText("2026-12-01 09:00 · 00b2").getAttribute("aria-current"),
    ).toBe("page");
  });

  test("run outputs show when they expire, and expired ones are tombstones", () => {
    const view = renderBrowser(
      { path: "/runs", pipeline: GRAPH_ID, run: RUN_ID, step: "e2e" },
      {
        area: "runs",
        page: {
          items: [
            output({}),
            output({
              name: "old.png",
              artifactId: parseUuidV7("0198f2c4-0000-7000-8000-0000000000c9"),
              kind: "image",
              sizeBytes: null,
              expired: true,
            }),
          ],
          nextAfter: null,
        },
        labels: {},
      },
    );

    const live = view.getByRole("row", { name: "trace.zip" });
    expect(within(live).getByText("expires in 20 days")).toBeTruthy();
    expect(live.getAttribute("data-expired")).toBeNull();
    const tombstone = view.getByRole("row", { name: "old.png" });
    expect(within(tombstone).getByText("Expired")).toBeTruthy();
    expect(tombstone.getAttribute("data-expired")).toBe("true");
    expect(within(tombstone).getByText("—")).toBeTruthy();
  });

  test("an empty search result says nothing matches, without the runs row", () => {
    const view = renderBrowser({ q: "zzz" }, searchListing([]));

    expect(view.queryAllByRole("row")).toEqual([]);
    expect(view.getByText("No matching files")).toBeTruthy();
  });

  test("a content hit shows the text around the match under its path", () => {
    const view = renderBrowser(
      { q: "acme" },
      searchListing([
        {
          ...file,
          area: "files",
          match: { in: "content", snippet: "billing contact for Acme Corp" },
        },
      ]),
    );

    const row = within(view.getByRole("row", { name: "accounts.json" }));
    expect(row.getByRole("link", { name: "/accounts.json" })).toBeTruthy();
    expect(row.getByText("billing contact for Acme Corp")).toBeTruthy();
  });

  test("search lists hits from both areas with their full paths, unsorted", () => {
    const startedAt = new Date(2026, 11, 18, 9, 5).toISOString();
    const view = renderBrowser(
      { path: "/runs", q: "trace" },
      searchListing([
        {
          ...file,
          area: "files",
          match: { in: "path" },
        },
        {
          ...output({
            path: "/e2e/trace.zip",
            relativeStorePath: "e2e/trace.zip",
          }),
          area: "runs",
          runsPath: "unused",
          place: {
            kind: "step",
            pipelineName: "nightly",
            runStartedAt: startedAt,
            runShortId: "00b2",
            nodeKey: "test",
          },
          location: {
            pipelineGraphId: GRAPH_ID,
            pipelineRunId: RUN_ID,
            nodeKey: "test",
            folder: "/e2e",
          },
          match: { in: "path" },
        } as FilesSearchHitContract,
      ]),
    );

    expect(
      view.getByRole("textbox", { name: "Search all files" }),
    ).toBeTruthy();
    expect(view.queryByRole("button", { name: "Name" })).toBeNull();
    expect(rowNames(view)).toEqual(["accounts.json", "trace.zip"]);
    const fileDetail = within(
      view.getByRole("row", { name: "accounts.json" }),
    ).getByRole("link", { name: "/accounts.json" });
    expect(fileDetail.getAttribute("href")).toBe(BASE);
    const outputDetail = within(
      view.getByRole("row", { name: "trace.zip" }),
    ).getByRole("link", {
      name: "/runs/nightly/2026-12-18 09:05 · 00b2/test/e2e/trace.zip",
    });
    expect(outputDetail.getAttribute("href")).toBe(
      `${BASE}?path=%2Fruns&pipeline=${GRAPH_ID}&run=${RUN_ID}&step=test&folder=%2Fe2e`,
    );
  });

  test("a one-character search asks for more", () => {
    const view = renderBrowser({ q: "a" }, searchListing([]));

    expect(view.getByText("Keep typing")).toBeTruthy();
  });

  test("shows usage against the plan's caps", () => {
    const view = renderBrowser({}, projectListing([]), {
      files: 12,
      bytes: 1024,
      limits: { maxFiles: 100, maxFileSizeBytes: 1, maxStorageBytes: null },
    });

    expect(view.getByText("12 / 100 (12%)")).toBeTruthy();
    expect(view.getByText("1.0 KiB (no limit)")).toBeTruthy();
  });
});
