import { describe, expect, test } from "bun:test";
import { CoreValidationError } from "@/lib/errors";
import {
  isProjectFilePath,
  isUnderFolder,
  joinPath,
  parentFolders,
  parseProjectFilePath,
  parseProjectFolderPath,
} from "@/files/project-file/contracts/project-file-path";

const codeOf = (run: () => unknown): string | null => {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(CoreValidationError);
    return (error as CoreValidationError).code;
  }
};

describe("project file paths", () => {
  test("accept absolute paths of letters, digits, '.', '_', ' ' and '-'", () => {
    for (const path of [
      "/a",
      "/reports/weekly/latest.html",
      "/My Reports/Q1 summary.v2_final-draft.pdf",
      "/.hidden",
      "/runs-old/a.txt",
      "/Runs/a.txt",
      `/${"x".repeat(511)}`,
    ]) {
      expect(parseProjectFilePath(path)).toBe(path as never);
    }
  });

  test("refuse malformed paths with FILES_INVALID_PATH", () => {
    for (const path of [
      "",
      "/",
      "reports/a.html",
      "/reports/",
      "/reports//a.html",
      "/reports/../a.html",
      "/reports/./a.html",
      "/..",
      "/ leading",
      "/trailing ",
      "/a/ b/c",
      "/back\\slash",
      "/tab\there",
      "/new\nline",
      "/café.txt",
      "/報告.txt",
      "/emoji-😀.png",
      "/colon:x",
      `/${"x".repeat(512)}`,
    ]) {
      expect(codeOf(() => parseProjectFilePath(path))).toBe(
        "FILES_INVALID_PATH",
      );
      expect(isProjectFilePath(path)).toBe(false);
    }
  });

  test("refuse a path of 513 characters and accept 512", () => {
    const at512 = `/${"a".repeat(511)}`;
    expect(at512.length).toBe(512);
    expect(isProjectFilePath(at512)).toBe(true);
    expect(codeOf(() => parseProjectFilePath(`${at512}b`))).toBe(
      "FILES_INVALID_PATH",
    );
  });

  test("reserve /runs and everything under it", () => {
    for (const path of ["/runs", "/runs/a.html", "/runs/x/y/z.txt"]) {
      expect(codeOf(() => parseProjectFilePath(path))).toBe(
        "FILES_RESERVED_PATH",
      );
    }
    expect(codeOf(() => parseProjectFolderPath("/runs"))).toBe(
      "FILES_RESERVED_PATH",
    );
    expect(parseProjectFolderPath("/runs/x", { allowRuns: true })).toBe(
      "/runs/x" as never,
    );
  });

  test("compare case-sensitively", () => {
    expect(isUnderFolder("/Reports/a.html", "/reports")).toBe(false);
    expect(isUnderFolder("/reports/a.html", "/reports")).toBe(true);
  });
});

describe("project folders", () => {
  test("accept the root and valid paths", () => {
    expect(parseProjectFolderPath("/")).toBe("/" as never);
    expect(parseProjectFolderPath("/reports/weekly")).toBe(
      "/reports/weekly" as never,
    );
    expect(codeOf(() => parseProjectFolderPath("/reports/"))).toBe(
      "FILES_INVALID_PATH",
    );
  });

  test("isUnderFolder matches whole segments", () => {
    expect(isUnderFolder("/reports/a.html", "/reports")).toBe(true);
    expect(isUnderFolder("/reports/x/b.html", "/reports")).toBe(true);
    expect(isUnderFolder("/reports", "/reports")).toBe(true);
    expect(isUnderFolder("/reports-old/c.html", "/reports")).toBe(false);
    expect(isUnderFolder("/reportsx", "/reports")).toBe(false);
    expect(isUnderFolder("/anything/here", "/")).toBe(true);
  });

  test("parentFolders lists every folder from the root down", () => {
    expect(parentFolders("/a.txt")).toEqual(["/"] as never);
    expect(parentFolders("/reports/weekly/latest.html")).toEqual([
      "/",
      "/reports",
      "/reports/weekly",
    ] as never);
  });

  test("joinPath joins and validates", () => {
    expect(joinPath("/", "a.html")).toBe("/a.html" as never);
    expect(joinPath("/reports", "x/b.html")).toBe("/reports/x/b.html" as never);
    expect(codeOf(() => joinPath("/reports", "../a"))).toBe(
      "FILES_INVALID_PATH",
    );
    expect(codeOf(() => joinPath("/", "runs/a"))).toBe("FILES_RESERVED_PATH");
  });
});
