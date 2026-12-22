import { describe, expect, test } from "bun:test";
import { normalizeFilesPath, runsSegments } from "../src/lib/files-api";
import {
  formatFileEntries,
  formatFileTime,
  formatFileWriter,
  formatFilesUsage,
  type FileView,
} from "../src/lib/files-format";
import { putTarget } from "../src/lib/files-transfer";

const TASK_RUN_ID = "0196a000-0000-7000-8000-0000000000cc";

const file = (path: string, overrides: Partial<FileView> = {}): FileView => ({
  type: "file",
  id: "0196a000-0000-7000-8000-000000000f01",
  path,
  name: path.split("/").at(-1) ?? "",
  revision: 2,
  sizeBytes: 2048,
  contentType: "text/markdown",
  kind: "generic",
  updatedAt: "2026-12-20T14:05:09.000Z",
  updatedByUserId: "0196a000-0000-7000-8000-00000000beef",
  updatedByTaskRunId: null,
  ...overrides,
});

describe("parsing paths", () => {
  test("normalizeFilesPath adds a leading slash and drops a trailing one", () => {
    expect(normalizeFilesPath(undefined)).toBe("/");
    expect(normalizeFilesPath("/")).toBe("/");
    expect(normalizeFilesPath("docs/")).toBe("/docs");
    expect(normalizeFilesPath("/docs/a.md")).toBe("/docs/a.md");
  });

  test("runsSegments splits below /runs, keeping spaces and dots", () => {
    expect(runsSegments("/runs")).toEqual([]);
    expect(runsSegments("/runs/nightly/2026-12-20 14:05 · 3f9a")).toEqual([
      "nightly",
      "2026-12-20 14:05 · 3f9a",
    ]);
  });

  test("putTarget keeps the local name when the path ends in /", () => {
    expect(putTarget("./out/report.md", "/reports/")).toBe(
      "/reports/report.md",
    );
    expect(putTarget("./out/report.md", "/")).toBe("/report.md");
    expect(putTarget("./out/report.md", "/reports/weekly.md")).toBe(
      "/reports/weekly.md",
    );
  });
});

describe("formatting", () => {
  test("formatFileTime shows minutes in UTC", () => {
    expect(formatFileTime("2026-12-20T14:05:09.000Z")).toBe("2026-12-20 14:05");
  });

  test("formatFileWriter prefers the task run and shortens ids", () => {
    expect(formatFileWriter(file("/a"))).toBe("user:0000beef");
    expect(
      formatFileWriter(
        file("/a", { updatedByTaskRunId: TASK_RUN_ID, updatedByUserId: null }),
      ),
    ).toBe("task-run:000000cc");
    expect(
      formatFileWriter(
        file("/a", { updatedByUserId: null, updatedByTaskRunId: null }),
      ),
    ).toBe("-");
  });

  test("formatFileEntries -l is a table of size, modified and writer", () => {
    expect(
      formatFileEntries(
        "/",
        [
          {
            type: "folder",
            name: "reports",
            path: "/reports",
            updatedAt: "2026-12-19T08:00:00.000Z",
            fileCount: 3,
            sizeBytes: 3482,
          },
          file("/notes.md"),
        ],
        { long: true },
      ),
    ).toEqual([
      "NAME      SIZE     MODIFIED          BY",
      "reports/  3.4 KiB  2026-12-19 08:00  3 files",
      "notes.md  2 KiB    2026-12-20 14:05  user:0000beef",
    ]);
  });

  test("formatFileEntries without -l lists names, folders with a slash", () => {
    expect(
      formatFileEntries(
        "/",
        [
          {
            type: "folder",
            name: "reports",
            path: "/reports",
            updatedAt: "2026-12-19T08:00:00.000Z",
            fileCount: 3,
            sizeBytes: 3482,
          },
          file("/notes.md"),
        ],
        { long: false },
      ),
    ).toEqual(["reports/", "notes.md"]);
    expect(formatFileEntries("/empty", [], { long: false })).toEqual([
      "/empty is empty.",
    ]);
  });

  test("formatFilesUsage shows each figure against its limit", () => {
    expect(
      formatFilesUsage({
        files: 12,
        bytes: 3482,
        limits: {
          maxFiles: 10_000,
          maxFileSizeBytes: 100 * 1024 ** 2,
          maxStorageBytes: 1024 ** 3,
        },
      }).slice(0, 3),
    ).toEqual([
      "Files:     12 / 10,000 (0.1%)",
      "Storage:   3.4 KiB / 1 GiB (<0.1%)",
      "Max file:  100 MiB",
    ]);
  });
});
