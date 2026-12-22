import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type ProjectFolderEntryContract,
  type RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";

installDom();

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const FILE_ID = "0198f2c4-0000-7000-8000-0000000000d4";
const ARTIFACT_ID = "0198f2c4-0000-7000-8000-0000000000c3";
const TASK_RUN_ID = "0198f2c4-0000-7000-8000-0000000000b2";
const TASK_ID = "0198f2c4-0000-7000-8000-0000000000e5";
const PIPELINE_RUN_ID = "0198f2c4-0000-7000-8000-0000000000f6";
const BUNDLE_ID = "0198f2c4-0000-7000-8000-0000000000a7";
const FILE_URL = "https://store.example.test/file?sig=1";
const OUTPUT_URL = "https://store.example.test/output?sig=1";

const calls = { fileUrl: 0, outputUrl: 0 };

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        files: {
          "download-url": {
            get: () => {
              calls.fileUrl += 1;
              return Promise.resolve({
                data: { url: FILE_URL, expiresInSeconds: 300 },
                error: null,
              });
            },
          },
        },
        artifacts: () => ({
          get: () =>
            Promise.resolve({
              data: {
                id: ARTIFACT_ID,
                taskRunId: TASK_RUN_ID,
                projectId: PROJECT_ID,
                relativeStorePath: "out/summary.md",
                sizeBytes: 64,
                contentType: "text/markdown",
                kind: "generic",
                createdAt: "2026-12-01T10:00:00.000Z",
                status: "available",
                pipelineRunId: PIPELINE_RUN_ID,
                turn: 1,
                attempt: 1,
                nodeKey: "summarize",
              },
              error: null,
            }),
        }),
      }),
      "task-runs": () => ({
        get: () => Promise.resolve({ data: { taskId: TASK_ID }, error: null }),
        artifacts: () => ({
          "download-url": {
            get: () => {
              calls.outputUrl += 1;
              return Promise.resolve({
                data: {
                  url: OUTPUT_URL,
                  sizeBytes: 64,
                  contentType: "text/markdown",
                  relativeStorePath: "out/summary.md",
                },
                error: null,
              });
            },
          },
        }),
      }),
    },
  }),
}));

const { cleanup, render, within } = await import("@testing-library/react");
const { FileDrawer } = await import("./file-drawer");
const { projectEntryRow, runOutputsEntryRow } = await import("./files-rows");
const { runsRootLocation } = await import("./files-location");
const { EXPIRED_MESSAGE } =
  await import("@/components/artifacts/artifact-media-preview");

const bodies = new Map<string, string>([
  [FILE_URL, '{"ok":true}'],
  [OUTPUT_URL, "# Summary"],
]);
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls.fileUrl = 0;
  calls.outputUrl = 0;
  globalThis.fetch = ((input: string) =>
    Promise.resolve(new Response(bodies.get(input) ?? ""))) as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

const projectPath = (...segments: string[]) =>
  ["/tester/demo", ...segments].join("/");

const projectFile: ProjectFolderEntryContract = {
  type: "file",
  id: parseUuidV7(FILE_ID),
  path: "/data/accounts.json",
  name: "accounts.json",
  revision: 2,
  sizeBytes: 11,
  contentType: "application/json",
  kind: "generic",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: parseUuidV7(TASK_RUN_ID),
};

const output = (
  overrides: Partial<Extract<RunOutputsEntryContract, { type: "output" }>> = {},
): RunOutputsEntryContract => ({
  type: "output",
  name: "summary.md",
  path: "/out/summary.md",
  artifactId: parseUuidV7(ARTIFACT_ID),
  taskRunId: parseUuidV7(TASK_RUN_ID),
  relativeStorePath: "out/summary.md",
  sizeBytes: 64,
  contentType: "text/markdown",
  kind: "generic",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  expired: false,
  bundle: null,
  ...overrides,
});

const fileRow = (
  entry: RunOutputsEntryContract | ProjectFolderEntryContract,
) => {
  const row =
    entry.type === "output"
      ? runOutputsEntryRow(runsRootLocation(), entry)
      : entry.type === "file"
        ? projectEntryRow(entry, {})
        : null;
  if (row?.type !== "file") throw new Error("expected a file row");
  return row;
};

const renderDrawer = (
  entry: RunOutputsEntryContract | ProjectFolderEntryContract,
) =>
  render(
    <FileDrawer
      projectId={PROJECT_ID}
      row={fileRow(entry)}
      projectPath={projectPath}
      onClose={() => {}}
      actions={<button type="button">Rename</button>}
    />,
  );

const drawer = () => within(document.body);

describe("FileDrawer", () => {
  test("a project file shows its preview, details and the run that wrote it", async () => {
    renderDrawer(projectFile);
    const body = drawer();
    expect(body.getByText("/data/accounts.json")).toBeTruthy();
    expect(body.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(body.getByRole("button", { name: "Rename" })).toBeTruthy();
    expect((await body.findByLabelText("accounts.json")).textContent).toBe(
      '{\n  "ok": true\n}',
    );
    const runLink = await body.findByRole("link", {
      name: "View the Task run",
    });
    expect(runLink.getAttribute("href")).toBe(
      `/tester/demo/runs/tasks/${TASK_ID}`,
    );
    expect(calls.fileUrl).toBe(1);
  });

  test("a run output previews and links to its artifact page, run and step", async () => {
    renderDrawer(output());
    const body = drawer();
    expect(await body.findByRole("heading", { name: "Summary" })).toBeTruthy();
    expect(
      body
        .getByRole("link", { name: /Open artifact page/ })
        .getAttribute("href"),
    ).toBe(`/projects/${PROJECT_ID}/artifacts/${ARTIFACT_ID}`);
    const run = await body.findByRole("link", { name: "View the run" });
    expect(run.getAttribute("href")).toBe(
      `/tester/demo/runs/${PIPELINE_RUN_ID}`,
    );
    expect(
      body.getByRole("link", { name: "summarize" }).getAttribute("href"),
    ).toBe(`/tester/demo/runs/${PIPELINE_RUN_ID}?step=summarize`);
  });

  test("an output in an HTML bundle links to the bundle page", async () => {
    renderDrawer(
      output({
        name: "index.html",
        contentType: "text/html",
        bundle: { id: parseUuidV7(BUNDLE_ID), name: "report" },
      }),
    );
    expect(
      drawer()
        .getByRole("link", { name: /Open report/ })
        .getAttribute("href"),
    ).toBe(`/projects/${PROJECT_ID}/artifact-bundles/${BUNDLE_ID}`);
    await drawer().findByRole("link", { name: "View the run" });
  });

  test("an expired output shows its empty state and no download", async () => {
    renderDrawer(output({ expired: true }));
    const body = drawer();
    expect(body.getByText(EXPIRED_MESSAGE)).toBeTruthy();
    expect(body.queryByRole("button", { name: "Download" })).toBeNull();
    expect(body.getByText("Expired")).toBeTruthy();
    await body.findByRole("link", { name: "View the run" });
    expect(calls.outputUrl).toBe(0);
  });
});
