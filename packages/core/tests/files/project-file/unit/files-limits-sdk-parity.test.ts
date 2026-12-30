import { describe, expect, test } from "bun:test";
import * as sdk from "@scarn/sdk/steps/files-limits";
import {
  filesGrantsCover,
  type FilesAction,
  type FilesGrant,
} from "@scarn/core/files/project-file/domain/files-actor";
import {
  FILES_ERROR_CODES,
  PROJECT_FILE_LIMITS,
} from "@scarn/core/files/project-file/contracts/project-file-limits";
import * as corePath from "@scarn/core/files/project-file/contracts/project-file-path";

describe("the SDK's copy of the files limits", () => {
  test("matches the server's", () => {
    expect(sdk.PROJECT_FILE_LIMITS).toEqual(PROJECT_FILE_LIMITS);
    expect(sdk.FILES_ERROR_CODES).toEqual(FILES_ERROR_CODES);
    expect(sdk.PROJECT_FILES_RUNS_ROOT).toBe(corePath.PROJECT_FILES_RUNS_ROOT);
  });

  test("checks paths as the server does", () => {
    const paths = [
      "/",
      "",
      "a.txt",
      "/a.txt",
      "/reports/weekly/latest.html",
      "/a b/c-d_e.f",
      "/trailing/",
      "/a//b",
      "/./a",
      "/a/..",
      "/ lead",
      "/trail /x",
      "/é.txt",
      "/runs",
      "/runs/x",
      "/runs-old/x",
      `/${"x".repeat(511)}`,
      `/${"x".repeat(512)}`,
    ];
    for (const path of paths) {
      expect(sdk.isProjectFilePath(path)).toBe(
        corePath.isProjectFilePath(path),
      );
      expect(sdk.isReservedProjectFilePath(path)).toBe(
        corePath.isReservedProjectFilePath(path),
      );
      let coreFolder = true;
      try {
        corePath.parseProjectFolderPath(path);
      } catch {
        coreFolder = false;
      }
      expect(sdk.isProjectFolderPath(path)).toBe(coreFolder);
    }
  });

  test("covers paths with grants as the server does", () => {
    const grantSets: FilesGrant[][] = [
      [{ action: "read", path: "/reports" }],
      [{ action: "write", path: "/reports" }],
      [{ action: "write", path: "/reports", overwrite: true }],
      [{ action: "delete", path: "/reports" }],
      [{ action: "read", path: "/" }],
      [
        { action: "read", path: "/inputs" },
        { action: "write", path: "/reports/weekly" },
      ],
    ];
    const actions: FilesAction[] = ["read", "write", "overwrite", "delete"];
    const paths = [
      "/reports",
      "/reports/a.html",
      "/reports/weekly/b.html",
      "/reports-old/c.html",
      "/inputs/x.json",
      "/other.txt",
    ];
    for (const grants of grantSets) {
      for (const action of actions) {
        for (const path of paths) {
          expect(sdk.filesGrantsCover(grants, action, path)).toBe(
            filesGrantsCover(grants, action, path),
          );
        }
      }
    }
  });
});
