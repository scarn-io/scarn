import { describe, expect, test } from "bun:test";
import { mkdir, readFile as readLocal, writeFile } from "node:fs/promises";
import path from "node:path";
import { FILES_TOOL_MAX_OUTPUT_CHARS } from "./_shared/files-tool-support";
import {
  fakeApi,
  fileInfo,
  filesGrant,
  filesWorkspace,
  json,
} from "./_shared/files-test-support";
import {
  downloadFile,
  listFiles,
  readFile,
  SCARN_FILES_DOWNLOAD_TOOL,
} from "./scarn-files-read-tools";

describe("scarn-files-read", () => {
  test.concurrent(
    "returns a text file's lines with its revision, capped",
    async () => {
      const directory = await filesWorkspace([filesGrant("read", "/")]);
      const long = Array.from(
        { length: 3_000 },
        (_, index) => `line ${String(index + 1)} ${"x".repeat(40)}`,
      ).join("\n");
      const { fetch } = fakeApi({
        "files-download-url": () =>
          json({
            file: fileInfo("/notes.md"),
            url: "http://store.test/get",
            expiresInSeconds: 60,
          }),
        "http://store.test/get": () => new Response(long),
      });

      const output = await readFile({ path: "/notes.md" }, directory, fetch);

      expect(output).toContain("revision 3");
      expect(output).toContain("`ifRevision: 3`");
      expect(output).toContain("line 1 ");
      expect(output.length).toBeLessThan(FILES_TOOL_MAX_OUTPUT_CHARS + 200);
      expect(output).toContain("output cut at");

      const page = await readFile(
        { path: "/notes.md", offset: 2_999, limit: 5 },
        directory,
        fetch,
      );
      expect(page).toContain("line 2999 ");
      expect(page).toContain("line 3000 ");
      expect(page).not.toContain("line 2998 ");
    },
  );

  test.concurrent("says how to read on past the line limit", async () => {
    const directory = await filesWorkspace([filesGrant("read", "/")]);
    const { fetch } = fakeApi({
      "files-download-url": () =>
        json({
          file: fileInfo("/a.txt"),
          url: "http://store.test/get",
          expiresInSeconds: 60,
        }),
      "http://store.test/get": () => new Response("a\nb\nc\nd"),
    });

    expect(
      await readFile({ path: "/a.txt", limit: 2 }, directory, fetch),
    ).toContain("lines 1–2 of 4; read on with `offset: 3`");
  });

  test.concurrent(
    "returns a binary file's details and suggests download",
    async () => {
      const directory = await filesWorkspace([filesGrant("read", "/")]);
      const { fetch, calls } = fakeApi({
        "files-download-url": () =>
          json({
            file: fileInfo("/shot.png", { contentType: "image/png" }),
            url: "http://store.test/get",
            expiresInSeconds: 60,
          }),
      });

      const output = await readFile({ path: "/shot.png" }, directory, fetch);

      expect(output).toContain("binary file");
      expect(output).toContain(SCARN_FILES_DOWNLOAD_TOOL);
      expect(calls).toHaveLength(1);
    },
  );
});

describe("scarn-files-list", () => {
  test.concurrent("lists to the depth asked, with last modified", async () => {
    const directory = await filesWorkspace([filesGrant("read", "/")]);
    const { fetch } = fakeApi({
      "files-list": (body) =>
        json(
          body["folder"] === "/"
            ? {
                folder: "/",
                items: [
                  {
                    type: "folder",
                    name: "reports",
                    path: "/reports",
                    updatedAt: "2026-12-03T00:00:00.000Z",
                    fileCount: 1,
                    sizeBytes: 12,
                  },
                  { ...fileInfo("/top.md"), type: "file" },
                ],
                nextAfter: null,
              }
            : {
                folder: "/reports",
                items: [{ ...fileInfo("/reports/a.md"), type: "file" }],
                nextAfter: null,
              },
        ),
    });

    const shallow = await listFiles({}, directory, fetch);
    const deep = await listFiles({ depth: 2 }, directory, fetch);

    expect(shallow).toContain("/reports/  (folder: 1 files");
    expect(shallow).toContain("modified 2026-12-02T00:00:00.000Z");
    expect(shallow).not.toContain("/reports/a.md");
    expect(deep).toContain("  /reports/a.md  (12 B, text/plain, revision 3");
  });
});

describe("scarn-files-download", () => {
  const downloadApi = () =>
    fakeApi({
      "files-download-url": () =>
        json({
          file: fileInfo("/data/in.csv"),
          url: "http://store.test/get",
          expiresInSeconds: 60,
        }),
      "http://store.test/get": () => new Response("a,b\n"),
    });

  test.concurrent("saves under .scarn/files by default", async () => {
    const directory = await filesWorkspace([filesGrant("read", "/")]);
    const { fetch } = downloadApi();

    const output = await downloadFile(
      { path: "/data/in.csv" },
      directory,
      fetch,
    );

    expect(JSON.parse(output)).toMatchObject({
      savedTo: ".scarn/files/data/in.csv",
      revision: 3,
      sizeBytes: 4,
    });
    expect(
      await readLocal(path.join(directory, ".scarn/files/data/in.csv"), "utf8"),
    ).toBe("a,b\n");
  });

  test.concurrent("refuses paths escaping the worktree", async () => {
    const directory = await filesWorkspace([filesGrant("read", "/")]);
    const { fetch, calls } = downloadApi();

    for (const to of ["../in.csv", "/tmp/in.csv", "a/../../in.csv"]) {
      expect(
        await downloadFile({ path: "/data/in.csv", to }, directory, fetch),
      ).toContain("is outside the worktree");
    }
    expect(calls).toHaveLength(0);
  });

  test.concurrent(
    "keeps an existing local file unless asked to overwrite",
    async () => {
      const directory = await filesWorkspace([filesGrant("read", "/")]);
      await mkdir(path.join(directory, "local"), { recursive: true });
      await writeFile(path.join(directory, "local/in.csv"), "old");
      const { fetch } = downloadApi();

      expect(
        await downloadFile(
          { path: "/data/in.csv", to: "local/in.csv" },
          directory,
          fetch,
        ),
      ).toContain("already exists");
      expect(
        await readLocal(path.join(directory, "local/in.csv"), "utf8"),
      ).toBe("old");

      await downloadFile(
        { path: "/data/in.csv", to: "local/in.csv", overwrite: true },
        directory,
        fetch,
      );
      expect(
        await readLocal(path.join(directory, "local/in.csv"), "utf8"),
      ).toBe("a,b\n");
    },
  );
});
