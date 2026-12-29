import { describe, expect, test } from "bun:test";
import { Features, FilesError } from "../src/steps";
import { createFakeFiles } from "../src/testing";

async function failure(promise: Promise<unknown>): Promise<FilesError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FilesError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

describe("createFakeFiles", () => {
  test("write creates at revision 1, and stat and read see it", async () => {
    const files = createFakeFiles([
      Features.files.write({ path: "/reports", overwrite: true }),
    ]);
    expect(await files.stat("/reports/a.html")).toBeNull();
    const written = await files.write("/reports/a.html", "<p>hi</p>");
    expect(written).toMatchObject({
      path: "/reports/a.html",
      name: "a.html",
      revision: 1,
      sizeBytes: 9,
      contentType: "text/html",
      kind: "generic",
    });
    expect((await files.stat("/reports/a.html"))?.id).toBe(written.id);
    expect(await files.readText("/reports/a.html")).toBe("<p>hi</p>");
    const again = await files.write("/reports/a.html", "<p>bye</p>");
    expect(again.revision).toBe(2);
    expect(again.id).toBe(written.id);
    expect(
      (await files.write("/reports/clip.mp4", new Uint8Array([1]))).kind,
    ).toBe("video");
  });

  test("grants cover their folder and everything below, not siblings", async () => {
    const files = createFakeFiles([Features.files.read({ path: "/reports" })], {
      files: [
        { path: "/reports/a.html", data: "a" },
        { path: "/reports/deep/b.html", data: "b" },
        { path: "/reports-old/c.html", data: "c" },
      ],
    });
    expect(await files.readText("/reports/a.html")).toBe("a");
    expect(await files.readText("/reports/deep/b.html")).toBe("b");
    expect((await failure(files.readText("/reports-old/c.html"))).code).toBe(
      "FILES_GRANT_MISSING",
    );
    expect((await failure(files.list("/"))).code).toBe("FILES_GRANT_MISSING");
  });

  test("write without overwrite only creates", async () => {
    const files = createFakeFiles([Features.files.write({ path: "/out" })]);
    await files.write("/out/a.txt", "1");
    const error = await failure(files.write("/out/a.txt", "2"));
    expect(error.code).toBe("FILES_ALREADY_EXISTS");
    expect(files.text("/out/a.txt")).toBe("1");
    expect((await failure(files.write("/elsewhere/a.txt", "1"))).code).toBe(
      "FILES_GRANT_MISSING",
    );
  });

  test("ifRevision 0 means only if missing; any other number only if still at it", async () => {
    const files = createFakeFiles([
      Features.files.write({ path: "/", overwrite: true }),
    ]);
    await files.write("/a.txt", "1", { ifRevision: 0 });
    expect(
      (await failure(files.write("/a.txt", "2", { ifRevision: 0 }))).code,
    ).toBe("FILES_REVISION_CONFLICT");
    expect(
      (await failure(files.write("/a.txt", "2", { ifRevision: 5 }))).code,
    ).toBe("FILES_REVISION_CONFLICT");
    expect(
      (await failure(files.write("/b.txt", "2", { ifRevision: 1 }))).code,
    ).toBe("FILES_REVISION_CONFLICT");
    expect((await files.write("/a.txt", "2", { ifRevision: 1 })).revision).toBe(
      2,
    );
  });

  test("delete implies overwrite; delete checks ifRevision and skips missing paths", async () => {
    const files = createFakeFiles([Features.files.delete({ path: "/tmp" })], {
      files: [{ path: "/tmp/a.txt", data: "abc", revision: 4 }],
    });
    expect((await files.write("/tmp/a.txt", "abcd")).revision).toBe(5);
    expect(
      (await failure(files.delete("/tmp/a.txt", { ifRevision: 4 }))).code,
    ).toBe("FILES_REVISION_CONFLICT");
    expect(await files.delete(["/tmp/a.txt", "/tmp/none.txt"])).toEqual({
      deleted: ["/tmp/a.txt"],
      bytesFreed: 4,
    });
    expect(files.files()).toEqual([]);
  });

  test("a delete needs a delete grant", async () => {
    const files = createFakeFiles([
      Features.files.delete({ path: "/tmp" }),
      Features.files.write({ path: "/keep", overwrite: true }),
    ]);
    expect((await failure(files.delete("/keep/a.txt"))).code).toBe(
      "FILES_GRANT_MISSING",
    );
  });

  test("move takes a file or a folder, keeps ids and never replaces", async () => {
    const files = createFakeFiles(
      [
        Features.files.delete({ path: "/drafts" }),
        Features.files.write({ path: "/published" }),
      ],
      {
        files: [
          { path: "/drafts/a.html", data: "a" },
          { path: "/drafts/sub/b.html", data: "b" },
          { path: "/published/taken.html", data: "t" },
        ],
      },
    );
    const before = await files.stat("/drafts/a.html");
    const result = await files.move("/drafts", "/published/week");
    expect(result.moved.map((move) => [move.from, move.to])).toEqual([
      ["/drafts/a.html", "/published/week/a.html"],
      ["/drafts/sub/b.html", "/published/week/sub/b.html"],
    ]);
    expect(files.files().map((file) => file.path)).toEqual([
      "/published/taken.html",
      "/published/week/a.html",
      "/published/week/sub/b.html",
    ]);
    expect(files.files()[1]?.id).toBe(before?.id ?? "");

    expect(
      (await failure(files.move("/published/week/a.html", "/drafts/a.html")))
        .code,
    ).toBe("FILES_GRANT_MISSING");

    const both = createFakeFiles([Features.files.delete({ path: "/" })], {
      files: [
        { path: "/x.txt", data: "x" },
        { path: "/y.txt", data: "y" },
      ],
    });
    expect((await failure(both.move("/x.txt", "/y.txt"))).code).toBe(
      "FILES_ALREADY_EXISTS",
    );
    expect((await failure(both.move("/none", "/z"))).code).toBe(
      "FILES_NOT_FOUND",
    );
    expect((await failure(both.move("/x.txt", "/x.txt/in"))).code).toBe(
      "FILES_INVALID_PATH",
    );
    expect(both.text("/x.txt")).toBe("x");
  });

  test("list shows subfolders first, then files, and pages", async () => {
    const files = createFakeFiles([Features.files.read({ path: "/" })], {
      files: [
        { path: "/b.txt", data: "bb" },
        { path: "/a.png", data: "a" },
        { path: "/docs/one.md", data: "1" },
        { path: "/docs/two/three.md", data: "333" },
        { path: "/art/pic.png", data: "p" },
      ],
    });
    const page = await files.list("/");
    expect(page.items.map((item) => `${item.type}:${item.name}`)).toEqual([
      "folder:art",
      "folder:docs",
      "file:a.png",
      "file:b.txt",
    ]);
    expect(page.items[1]).toMatchObject({
      path: "/docs",
      fileCount: 2,
      sizeBytes: 4,
    });
    expect(page.nextAfter).toBeNull();

    const first = await files.list("/", { limit: 3 });
    expect(first.items).toHaveLength(3);
    const second = await files.list("/", {
      limit: 3,
      ...(first.nextAfter ? { after: first.nextAfter } : {}),
    });
    expect(second.items.map((item) => item.name)).toEqual(["b.txt"]);
    expect(second.nextAfter).toBeNull();

    expect(
      (await files.list("/", { kind: "image" })).items.map((item) => item.name),
    ).toEqual(["a.png"]);
    expect(
      (await files.list("/", { q: "DO" })).items.map((item) => item.name),
    ).toEqual(["docs"]);
    expect((await files.list("/docs")).items.map((item) => item.name)).toEqual([
      "two",
      "one.md",
    ]);
  });

  test("paths are checked as the server checks them", async () => {
    const files = createFakeFiles([
      Features.files.write({ path: "/", overwrite: true }),
    ]);
    expect((await failure(files.write("/runs/x.txt", "x"))).code).toBe(
      "FILES_RESERVED_PATH",
    );
    const reserved = createFakeFiles([Features.files.read({ path: "/" })]);
    expect((await failure(reserved.read("/runs/x/y.txt"))).code).toBe(
      "FILES_RESERVED_PATH",
    );
    expect((await failure(files.write("/a//b.txt", "x"))).code).toBe(
      "FILES_INVALID_PATH",
    );
    expect((await failure(files.read("/missing.txt"))).code).toBe(
      "FILES_NOT_FOUND",
    );
  });
});
