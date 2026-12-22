import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  API,
  fakeApi,
  fileInfo,
  filesGrant,
  filesWorkspace,
  json,
  problem,
} from "./_shared/files-test-support";
import { writeProjectFile } from "./scarn-files-write-tools";

describe("scarn-files-write", () => {
  test.concurrent(
    "starts the upload, PUTs the bytes without a content-type and records it",
    async () => {
      const directory = await filesWorkspace([filesGrant("write", "/reports")]);
      const { fetch, calls } = fakeApi({
        "files-uploads": () =>
          json({
            uploadId: "up-1",
            uploadUrl: "http://store.test/put",
            expiresInSeconds: 900,
          }),
        "http://store.test/put": () => new Response(null, { status: 200 }),
        "files-uploads/up-1/record": () =>
          json(fileInfo("/reports/a.md", { revision: 1, sizeBytes: 5 })),
      });

      const output = await writeProjectFile(
        { path: "/reports/a.md", content: "hello" },
        directory,
        fetch,
      );

      expect(JSON.parse(output)).toEqual({
        path: "/reports/a.md",
        revision: 1,
        sizeBytes: 5,
        contentType: "text/plain",
      });
      expect(calls.map((call) => call.url)).toEqual([
        `${API}files-uploads`,
        "http://store.test/put",
        `${API}files-uploads/up-1/record`,
      ]);
      expect(calls[0]?.body).toEqual({
        claimToken: "claim-1",
        path: "/reports/a.md",
        sizeBytes: 5,
        ifRevision: 0,
      });
      expect(calls[1]?.method).toBe("PUT");
      expect(calls[1]?.body).toBe("hello");
      expect(calls[1]?.headers.get("content-length")).toBe("5");
      expect(calls[1]?.headers.get("content-type")).toBeNull();
      expect(calls[2]?.body).toEqual({ claimToken: "claim-1", sizeBytes: 5 });
    },
  );

  test.concurrent("uploads a worktree file", async () => {
    const directory = await filesWorkspace([filesGrant("write", "/")]);
    await writeFile(path.join(directory, "out.csv"), "a,b\n1,2\n");
    const { fetch, calls } = fakeApi({
      "files-uploads": () =>
        json({
          uploadId: "up-1",
          uploadUrl: "http://store.test/put",
          expiresInSeconds: 900,
        }),
      "http://store.test/put": () => new Response(null, { status: 200 }),
      "files-uploads/up-1/record": () => json(fileInfo("/out.csv")),
    });

    await writeProjectFile(
      { path: "/out.csv", from: "out.csv" },
      directory,
      fetch,
    );

    expect(calls[1]?.body).toBe("a,b\n1,2\n");
    expect(calls[1]?.headers.get("content-length")).toBe("8");
    expect(calls[1]?.headers.get("content-type")).toBeNull();
  });

  test.concurrent("refuses a `from` outside the worktree", async () => {
    const directory = await filesWorkspace([filesGrant("write", "/")]);
    const { fetch, calls } = fakeApi({});

    for (const from of ["../secret.txt", "/etc/hosts"]) {
      expect(
        await writeProjectFile({ path: "/a.txt", from }, directory, fetch),
      ).toContain("is outside the worktree");
    }
    expect(calls).toHaveLength(0);
  });

  test.concurrent(
    "relays the API's refusal of a write outside the grant",
    async () => {
      const directory = await filesWorkspace([filesGrant("write", "/reports")]);
      const { fetch, calls } = fakeApi({
        "files-uploads": () =>
          problem(
            403,
            "FILES_GRANT_MISSING",
            "No files grant covers write on /other/a.md",
          ),
      });

      const output = await writeProjectFile(
        { path: "/other/a.md", content: "x" },
        directory,
        fetch,
      );

      expect(output).toContain(
        "Writing /other/a.md failed (HTTP 403 FILES_GRANT_MISSING)",
      );
      expect(output).toContain("write under /reports");
      expect(calls).toHaveLength(1);
    },
  );

  test.concurrent("overwriting needs ifRevision", async () => {
    const directory = await filesWorkspace([
      filesGrant("write", "/reports", true),
    ]);
    const { fetch, calls } = fakeApi({
      "files-uploads": (body) =>
        body["ifRevision"] === 0
          ? problem(409, "FILES_REVISION_CONFLICT", "A file already exists", {
              path: "/reports/a.md",
              expected: 0,
              actual: 3,
            })
          : json({
              uploadId: "up-1",
              uploadUrl: "http://store.test/put",
              expiresInSeconds: 900,
            }),
      "http://store.test/put": () => new Response(null, { status: 200 }),
      "files-uploads/up-1/record": () =>
        json(fileInfo("/reports/a.md", { revision: 4 })),
    });

    const refused = await writeProjectFile(
      { path: "/reports/a.md", content: "new" },
      directory,
      fetch,
    );
    const replaced = await writeProjectFile(
      { path: "/reports/a.md", content: "new", ifRevision: 3 },
      directory,
      fetch,
    );

    expect(refused).toContain("FILES_REVISION_CONFLICT");
    expect(refused).toContain("pass the revision you got as `ifRevision`");
    expect(JSON.parse(replaced)).toMatchObject({ revision: 4 });
    expect(calls[1]?.body).toMatchObject({ ifRevision: 3 });
  });

  test.concurrent("says a create-only grant can't replace a file", async () => {
    const directory = await filesWorkspace([filesGrant("write", "/reports")]);
    const { fetch } = fakeApi({
      "files-uploads": () =>
        problem(409, "FILES_REVISION_CONFLICT", "A file already exists", {
          expected: 0,
          actual: 1,
        }),
    });

    expect(
      await writeProjectFile(
        { path: "/reports/a.md", content: "x" },
        directory,
        fetch,
      ),
    ).toContain("may only create new files there");
  });
});
