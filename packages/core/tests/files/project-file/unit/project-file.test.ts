import { describe, expect } from "bun:test";
import { CoreError } from "@/lib/errors";
import {
  assertMayWrite,
  FilesAlreadyExistsError,
  FilesRevisionConflictError,
  inferKind,
  projectFileObjectKey,
} from "@/files/project-file/domain/project-file";
import { PROJECT_FILE_LIMITS } from "@/files/project-file/contracts/project-file-limits";
import {
  filesGrantsCover,
  type FilesGrant,
} from "@/files/project-file/domain/files-actor";
import { concurrentTest } from "tests/utils";

const errorOf = (run: () => unknown): CoreError | null => {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    return error as CoreError;
  }
};

describe("project file limits", () => {
  concurrentTest("match ADR 0037 decision 9", () => {
    expect(PROJECT_FILE_LIMITS).toEqual({
      maxFileSizeBytes: 100 * 1024 * 1024,
      maxPathLength: 512,
      listPageSize: 200,
      maxCallsPerTaskRun: 2_000,
      maxFilesPerMove: 10_000,
    });
  });

  concurrentTest("object keys are files/<project>/<file>/<upload>", () => {
    expect(projectFileObjectKey("p", "f", "u")).toBe("files/p/f/u");
  });
});

describe("inferKind", () => {
  concurrentTest("uses a specific content type first", () => {
    expect(inferKind("/a.bin", "image/png")).toBe("image");
    expect(inferKind("/a.bin", "video/mp4; codecs=avc1")).toBe("video");
    expect(inferKind("/a.png", "text/plain")).toBe("generic");
  });

  concurrentTest("falls back to the extension", () => {
    expect(inferKind("/shots/a.PNG", null)).toBe("image");
    expect(inferKind("/clip.webm", "application/octet-stream")).toBe("video");
    expect(inferKind("/report.html", undefined)).toBe("generic");
    expect(inferKind("/trace.zip", null)).toBe("generic");
    expect(inferKind("/noext", null)).toBe("generic");
    expect(inferKind("/.png", null)).toBe("generic");
  });
});

describe("assertMayWrite", () => {
  const existing = { revision: 3 };

  concurrentTest("creates when nothing exists", () => {
    expect(
      errorOf(() => {
        assertMayWrite(null, { path: "/a", overwrite: false });
      }),
    ).toBeNull();
    expect(
      errorOf(() => {
        assertMayWrite(null, { path: "/a", overwrite: false, ifRevision: 0 });
      }),
    ).toBeNull();
  });

  concurrentTest("refuses to replace without overwrite (409)", () => {
    const error = errorOf(() => {
      assertMayWrite(existing, { path: "/a", overwrite: false });
    });
    expect(error).toBeInstanceOf(FilesAlreadyExistsError);
    expect(error?.code).toBe("FILES_ALREADY_EXISTS");
    expect(error?.status).toBe(409);
  });

  concurrentTest("replaces with overwrite", () => {
    expect(
      errorOf(() => {
        assertMayWrite(existing, { path: "/a", overwrite: true });
      }),
    ).toBeNull();
    expect(
      errorOf(() => {
        assertMayWrite(existing, {
          path: "/a",
          overwrite: true,
          ifRevision: 3,
        });
      }),
    ).toBeNull();
  });

  concurrentTest("refuses a revision mismatch (409)", () => {
    for (const [current, ifRevision] of [
      [existing, 0],
      [existing, 2],
      [null, 1],
    ] as const) {
      const error = errorOf(() => {
        assertMayWrite(current, { path: "/a", overwrite: true, ifRevision });
      });
      expect(error).toBeInstanceOf(FilesRevisionConflictError);
      expect(error?.code).toBe("FILES_REVISION_CONFLICT");
      expect(error?.status).toBe(409);
    }
  });
});

describe("filesGrantsCover", () => {
  const read: FilesGrant = { action: "read", path: "/reports" };
  const write: FilesGrant = { action: "write", path: "/reports" };
  const overwrite: FilesGrant = {
    action: "write",
    path: "/reports",
    overwrite: true,
  };
  const remove: FilesGrant = { action: "delete", path: "/reports" };

  concurrentTest("covers the folder and everything below, not siblings", () => {
    expect(filesGrantsCover([read], "read", "/reports/a.html")).toBe(true);
    expect(filesGrantsCover([read], "read", "/reports/x/b.html")).toBe(true);
    expect(filesGrantsCover([read], "read", "/reports-old/c.html")).toBe(false);
    expect(filesGrantsCover([read], "read", "/Reports/a.html")).toBe(false);
    expect(filesGrantsCover([], "read", "/reports/a.html")).toBe(false);
  });

  concurrentTest("a grant on / covers every path", () => {
    expect(
      filesGrantsCover([{ action: "read", path: "/" }], "read", "/a/b.txt"),
    ).toBe(true);
  });

  concurrentTest("read covers only read", () => {
    expect(filesGrantsCover([read], "write", "/reports/a")).toBe(false);
    expect(filesGrantsCover([read], "overwrite", "/reports/a")).toBe(false);
    expect(filesGrantsCover([read], "delete", "/reports/a")).toBe(false);
  });

  concurrentTest("write implies read, and overwrite only when granted", () => {
    expect(filesGrantsCover([write], "read", "/reports/a")).toBe(true);
    expect(filesGrantsCover([write], "write", "/reports/a")).toBe(true);
    expect(filesGrantsCover([write], "overwrite", "/reports/a")).toBe(false);
    expect(filesGrantsCover([write], "delete", "/reports/a")).toBe(false);
    expect(filesGrantsCover([overwrite], "overwrite", "/reports/a")).toBe(true);
    expect(filesGrantsCover([overwrite], "delete", "/reports/a")).toBe(false);
  });

  concurrentTest("delete implies write with overwrite", () => {
    for (const action of ["read", "write", "overwrite", "delete"] as const) {
      expect(filesGrantsCover([remove], action, "/reports/a")).toBe(true);
    }
    expect(filesGrantsCover([remove], "delete", "/reports-old/a")).toBe(false);
  });

  concurrentTest("combines grants on different folders", () => {
    const grants = [read, { action: "write", path: "/out" } as FilesGrant];
    expect(filesGrantsCover(grants, "write", "/out/a")).toBe(true);
    expect(filesGrantsCover(grants, "write", "/reports/a")).toBe(false);
  });
});
