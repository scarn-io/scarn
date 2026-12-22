import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  apiState,
  csv,
  dialog,
  file,
  fireEvent,
  problem,
  READER,
  renderPage,
  resetFilesHarness,
  restoreFilesHarness,
  subfolder,
  waitFor,
} from "./files-page-client-test-support";

describe("FilesPageClient writes", () => {
  beforeEach(resetFilesHarness);
  afterEach(restoreFilesHarness);

  test("renames a file in place through the path field", async () => {
    const view = renderPage();

    fireEvent.click(
      view.getByRole("button", { name: "Rename or move q4.csv" }),
    );
    fireEvent.change(dialog(view).getByLabelText("Path"), {
      target: { value: "q4-final.csv" },
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(
        view.getByText("Moved /reports/q4.csv to /reports/q4-final.csv."),
      ).toBeTruthy();
    });
    expect(apiState.moveCalls).toEqual([
      { from: "/reports/q4.csv", to: "/reports/q4-final.csv" },
    ]);
  });

  test("moving onto an existing file says nothing was replaced", async () => {
    apiState.moveResult = problem(409, {
      code: "FILES_ALREADY_EXISTS",
      meta: { path: "/archive/old" },
    });
    const view = renderPage();

    fireEvent.click(view.getByRole("button", { name: "Rename or move old" }));
    fireEvent.change(dialog(view).getByLabelText("Path"), {
      target: { value: "/archive/old" },
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(
        dialog(view).getByText(/Something is already at \/archive\/old/),
      ).toBeTruthy();
    });
  });

  test("deletes one file with its revision after confirming", async () => {
    const view = renderPage();

    fireEvent.click(view.getByRole("button", { name: "Delete q4.csv" }));
    fireEvent.click(dialog(view).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(view.getByText("Deleted /reports/q4.csv.")).toBeTruthy();
    });
    expect(apiState.deleteCalls).toEqual([
      { paths: ["/reports/q4.csv"], ifRevision: 3 },
    ]);
  });

  test("deletes the selected files together", async () => {
    const other = {
      ...file,
      id: parseUuidV7("0198f2c4-0000-7000-8000-0000000000d5"),
      path: "/reports/q3.csv",
      name: "q3.csv",
    };
    const view = renderPage({ items: [subfolder, file, other] });

    expect(view.queryByRole("checkbox", { name: "Select old" })).toBeNull();
    fireEvent.click(view.getByRole("checkbox", { name: "Select all files" }));
    fireEvent.click(view.getByRole("button", { name: "Delete 2 selected" }));
    fireEvent.click(dialog(view).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(view.getByText("Deleted 2 files.")).toBeTruthy();
    });
    expect(apiState.deleteCalls).toEqual([
      { paths: ["/reports/q4.csv", "/reports/q3.csv"] },
    ]);
  });

  test("a reader sees the actions disabled, with why", () => {
    const view = renderPage({ permissions: READER });

    const upload = view.getByRole("button", { name: "Upload" });
    expect((upload as HTMLButtonElement).disabled).toBe(true);
    expect(
      (
        view.getByRole("button", {
          name: "Rename or move q4.csv",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (view.getByRole("button", { name: "Delete q4.csv" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(view.queryByRole("checkbox")).toBeNull();
    expect(upload.closest("span")?.getAttribute("aria-label")).toBe(
      "You need permission to write files in this project.",
    );

    fireEvent.drop(view.getByTestId("files-drop-zone"), {
      dataTransfer: { types: ["Files"], files: [csv()] },
    });
    expect(view.queryByRole("dialog")).toBeNull();
  });

  test("under /runs uploading is disabled and rows have no actions", () => {
    const view = renderPage({ params: { path: "/runs" } });

    const upload = view.getByRole("button", { name: "Upload" });
    expect((upload as HTMLButtonElement).disabled).toBe(true);
    expect(upload.closest("span")?.getAttribute("aria-label")).toBe(
      "Run outputs are read-only.",
    );
    expect(view.queryByRole("columnheader", { name: "Actions" })).toBeNull();
  });
});
