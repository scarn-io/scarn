import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type RunOutputsEntryContract,
} from "@scarn/api/frontend-contracts";
import {
  apiState,
  dialog,
  fireEvent,
  problem,
  READER,
  renderPage,
  resetFilesHarness,
  restoreFilesHarness,
  routerState,
  waitFor,
} from "./files-page-client-test-support";

const ARTIFACT_ID = "0198f2c4-0000-7000-8000-0000000000a1";
const TASK_RUN_ID = "0198f2c4-0000-7000-8000-0000000000b2";
const RUNS = { path: "/runs", pipeline: "other" };

const output = (
  overrides: Partial<Extract<RunOutputsEntryContract, { type: "output" }>> = {},
): RunOutputsEntryContract => ({
  type: "output",
  name: "report.html",
  path: "/out/report.html",
  artifactId: parseUuidV7(ARTIFACT_ID),
  taskRunId: parseUuidV7(TASK_RUN_ID),
  relativeStorePath: "out/report.html",
  sizeBytes: 64,
  contentType: "text/html",
  kind: "generic",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  expired: false,
  bundle: null,
  ...overrides,
});

const saveButton = (view: ReturnType<typeof renderPage>) =>
  view.getByRole("button", { name: "Save report.html to Files" });

describe("FilesPageClient Save to Files", () => {
  beforeEach(resetFilesHarness);
  afterEach(restoreFilesHarness);

  test("saves a run output create-only to /<file name> by default", async () => {
    apiState.saveResults = [
      {
        data: { files: [{ path: "/report.html" }] },
        error: null,
      },
    ];
    const view = renderPage({ params: RUNS, runItems: [output()] });

    fireEvent.click(saveButton(view));
    expect(dialog(view).getByLabelText("Path")).toHaveProperty(
      "value",
      "/report.html",
    );
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(view.getByText("Saved report.html to /report.html.")).toBeTruthy();
    });
    expect(apiState.saveCalls).toEqual([
      { artifactId: ARTIFACT_ID, destination: "/report.html", ifRevision: 0 },
    ]);
    expect(routerState.refreshes).toBe(1);
  });

  test("asks before replacing a file, then saves against its revision", async () => {
    apiState.saveResults = [
      problem(409, {
        code: "FILES_REVISION_CONFLICT",
        meta: { path: "/kept/report.html", expected: 0, actual: 4 },
      }),
    ];
    const view = renderPage({ params: RUNS, runItems: [output()] });

    fireEvent.click(saveButton(view));
    fireEvent.change(dialog(view).getByLabelText("Path"), {
      target: { value: "kept/" },
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(view.getByText("Replace the file?")).toBeTruthy();
    });
    expect(dialog(view).getByText("/kept/report.html")).toBeTruthy();
    fireEvent.click(dialog(view).getByRole("button", { name: "Replace" }));

    await waitFor(() => {
      expect(apiState.saveCalls).toHaveLength(2);
    });
    expect(apiState.saveCalls).toEqual([
      { artifactId: ARTIFACT_ID, destination: "/kept/", ifRevision: 0 },
      {
        artifactId: ARTIFACT_ID,
        destination: "/kept/report.html",
        ifRevision: 4,
      },
    ]);
  });

  test("an expired output's refusal shows in the dialog", async () => {
    apiState.saveResults = [
      problem(410, { code: "FILES_SOURCE_EXPIRED", detail: "gone" }),
    ];
    const view = renderPage({ params: RUNS, runItems: [output()] });

    fireEvent.click(saveButton(view));
    fireEvent.click(dialog(view).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        dialog(view).getByText(
          "That run output has expired, so its contents are gone and it can't be saved.",
        ),
      ).toBeTruthy();
    });
  });

  test("is disabled without files:write, and for an expired output", () => {
    const reader = renderPage({
      permissions: READER,
      params: RUNS,
      runItems: [output()],
    });
    expect(saveButton(reader)).toHaveProperty("disabled", true);
    reader.unmount();

    const expired = renderPage({
      params: RUNS,
      runItems: [output({ expired: true })],
    });
    expect(saveButton(expired)).toHaveProperty("disabled", true);
  });
});
