import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  apiState,
  csv,
  dialog,
  fireEvent,
  pickFiles,
  problem,
  renderPage,
  resetFilesHarness,
  restoreFilesHarness,
  routerState,
  UPLOAD_ID,
  UPLOAD_URL,
  waitFor,
} from "./files-page-client-test-support";

describe("FilesPageClient uploads", () => {
  beforeEach(resetFilesHarness);
  afterEach(restoreFilesHarness);

  test("uploads into the current folder: start, PUT the bytes, record", async () => {
    const view = renderPage();
    const picked = csv("summary.csv");

    pickFiles(view, [picked]);
    expect(dialog(view).getByLabelText("Folder")).toHaveProperty(
      "value",
      "/reports",
    );
    fireEvent.click(dialog(view).getByRole("button", { name: "Upload" }));

    await waitFor(() => {
      expect(view.getByText("Uploaded 1 file to /reports.")).toBeTruthy();
    });
    expect(apiState.uploadCalls).toEqual([
      {
        path: "/reports/summary.csv",
        sizeBytes: picked.size,
        ifRevision: 0,
        contentType: "text/csv",
      },
    ]);
    expect(apiState.putCalls).toEqual([
      { url: UPLOAD_URL, contentType: "text/csv" },
    ]);
    expect(apiState.recordCalls).toEqual([
      { uploadId: UPLOAD_ID, sizeBytes: picked.size },
    ]);
    expect(routerState.refreshes).toBe(1);
  });

  test("typing a new folder in the upload dialog uploads into it", async () => {
    const view = renderPage();

    pickFiles(view, [csv("summary.csv")]);
    fireEvent.change(dialog(view).getByLabelText("Folder"), {
      target: { value: "/reports/2026/" },
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Upload" }));

    await waitFor(() => {
      expect(apiState.recordCalls).toHaveLength(1);
    });
    expect(apiState.uploadCalls[0]?.path).toBe("/reports/2026/summary.csv");
  });

  test("dropping files on the table opens the upload dialog", () => {
    const view = renderPage();

    fireEvent.drop(view.getByTestId("files-drop-zone"), {
      dataTransfer: { types: ["Files"], files: [csv("a.csv"), csv("b.csv")] },
    });

    expect(dialog(view).getByText("a.csv (8 B)")).toBeTruthy();
    expect(view.getByText("Upload 2 files")).toBeTruthy();
  });

  test("asks before overwriting, then uploads with the file's revision", async () => {
    apiState.uploadResults = [
      problem(409, {
        code: "FILES_REVISION_CONFLICT",
        detail: "conflict",
        meta: { path: "/reports/q4.csv", expected: 0, actual: 3 },
      }),
    ];
    const view = renderPage();

    pickFiles(view, [csv()]);
    fireEvent.click(dialog(view).getByRole("button", { name: "Upload" }));

    await waitFor(() => {
      expect(view.getByText("Replace the file?")).toBeTruthy();
    });
    expect(apiState.putCalls).toHaveLength(0);
    expect(dialog(view).getByText("/reports/q4.csv")).toBeTruthy();

    fireEvent.click(dialog(view).getByRole("button", { name: "Replace" }));

    await waitFor(() => {
      expect(view.getByText("Replaced 1 file.")).toBeTruthy();
    });
    expect(apiState.uploadCalls.map((call) => call.ifRevision)).toEqual([0, 3]);
    expect(apiState.recordCalls).toHaveLength(1);
  });

  test("a file changed by someone else while overwriting is reported", async () => {
    apiState.uploadResults = [
      problem(409, {
        code: "FILES_REVISION_CONFLICT",
        meta: { path: "/reports/q4.csv", expected: 0, actual: 3 },
      }),
      problem(409, {
        code: "FILES_REVISION_CONFLICT",
        meta: { path: "/reports/q4.csv", expected: 3, actual: 4 },
      }),
    ];
    const view = renderPage();

    pickFiles(view, [csv()]);
    fireEvent.click(dialog(view).getByRole("button", { name: "Upload" }));
    await waitFor(() => {
      expect(view.getByText("Replace the file?")).toBeTruthy();
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Replace" }));

    await waitFor(() => {
      expect(
        view.getByText(
          "The file at /reports/q4.csv changed since you opened it. The list now shows its latest version; check it before you try again.",
        ),
      ).toBeTruthy();
    });
    expect(apiState.recordCalls).toHaveLength(0);
    expect(routerState.refreshes).toBe(1);
  });

  test("a full org shows the storage message in the upload dialog", async () => {
    apiState.uploadResults = [
      problem(402, {
        code: "USAGE_LIMIT_EXCEEDED_STORAGE",
        meta: { current: 1024, limit: 1024 },
      }),
    ];
    const view = renderPage();

    pickFiles(view, [csv()]);
    fireEvent.click(dialog(view).getByRole("button", { name: "Upload" }));

    await waitFor(() => {
      expect(
        dialog(view).getByText(/Your organization is out of storage/),
      ).toBeTruthy();
    });
  });
});
