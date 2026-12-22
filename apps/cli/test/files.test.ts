import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { CliError } from "../src/lib/cli-error";
import { rejection } from "./action-harness";
import {
  ARTIFACT_ID,
  BASE,
  file,
  PIPELINE_ID,
  problem,
  query,
  RUN_ID,
  setup,
  TASK_RUN_ID,
  type Reply,
  type Sent,
} from "./files-harness";

setDefaultTimeout(15_000);

describe("scarn files ls", () => {
  test("follows every page and passes --sort", async () => {
    const { sent, run } = setup(({ query: q }) =>
      new URLSearchParams(q).get("after") === "p2"
        ? {
            body: {
              folder: "/docs",
              items: [file("/docs/b.md")],
              nextAfter: null,
            },
          }
        : {
            body: {
              folder: "/docs",
              items: [file("/docs/a.md")],
              nextAfter: "p2",
            },
          },
    );

    const stdout = await run(["ls", "docs", "--sort", "modified"]);

    expect(sent.map((call) => call.path)).toEqual([
      `${BASE}/files`,
      `${BASE}/files`,
    ]);
    expect(query(sent[0])).toEqual({ folder: "/docs", sort: "modified" });
    expect(query(sent[1])).toEqual({
      folder: "/docs",
      sort: "modified",
      after: "p2",
    });
    expect(stdout).toBe("a.md\nb.md\n");
  });

  test("/runs/... resolves display names to ids level by level", async () => {
    const { sent, run } = setup(({ query: q }) => {
      const params = Object.fromEntries(new URLSearchParams(q));
      if (params["pipelineRunId"] !== undefined) {
        return {
          body: {
            items: [
              {
                type: "step",
                name: "e2e",
                nodeKey: "e2e",
                updatedAt: "2026-12-20T14:10:00.000Z",
                outputCount: 1,
              },
            ],
            nextAfter: null,
          },
        };
      }
      if (params["pipelineGraphId"] !== undefined) {
        return {
          body: {
            items: [
              {
                type: "pipelineRun",
                name: "2026-12-20 14:05 · 3f9a",
                pipelineRunId: RUN_ID,
                startedAt: "2026-12-20T14:05:00.000Z",
                shortId: "3f9a",
                updatedAt: "2026-12-20T14:10:00.000Z",
                outputCount: 1,
              },
            ],
            nextAfter: null,
          },
        };
      }
      return {
        body: {
          items: [
            {
              type: "pipeline",
              name: "nightly",
              key: "nightly",
              pipelineGraphId: PIPELINE_ID,
              updatedAt: "2026-12-20T14:10:00.000Z",
              outputCount: 1,
            },
            {
              type: "other",
              name: "Other",
              updatedAt: "2026-12-19T14:10:00.000Z",
              outputCount: 0,
            },
          ],
          nextAfter: null,
        },
      };
    });

    const stdout = await run([
      "ls",
      "/runs/nightly/2026-12-20 14:05 · 3f9a",
      "-l",
    ]);

    expect(sent.map(query)).toEqual([
      {},
      { pipelineGraphId: PIPELINE_ID },
      { pipelineGraphId: PIPELINE_ID, pipelineRunId: RUN_ID },
    ]);
    expect(stdout).toContain("e2e/  -     2026-12-20 14:10  1 output");
  });

  test("below a step the rest of the path is the folder, and ids work", async () => {
    const { sent, run } = setup(({ query: q }) => {
      const params = Object.fromEntries(new URLSearchParams(q));
      if (params["nodeKey"] !== undefined) {
        return { body: { items: [], nextAfter: null } };
      }
      const items =
        params["pipelineRunId"] !== undefined
          ? [
              {
                type: "step",
                name: "e2e",
                nodeKey: "e2e",
                updatedAt: "2026-12-20T14:10:00.000Z",
                outputCount: 1,
              },
            ]
          : params["pipelineGraphId"] !== undefined
            ? [
                {
                  type: "pipelineRun",
                  name: "2026-12-20 14:05 · 3f9a",
                  pipelineRunId: RUN_ID,
                  startedAt: "2026-12-20T14:05:00.000Z",
                  shortId: "3f9a",
                  updatedAt: "2026-12-20T14:10:00.000Z",
                  outputCount: 1,
                },
              ]
            : [
                {
                  type: "pipeline",
                  name: "nightly",
                  key: "nightly",
                  pipelineGraphId: PIPELINE_ID,
                  updatedAt: "2026-12-20T14:10:00.000Z",
                  outputCount: 1,
                },
              ];
      return { body: { items, nextAfter: null } };
    });

    const stdout = await run(["ls", `/runs/${PIPELINE_ID}/3f9a/e2e/traces`]);

    expect(query(sent.at(-1))).toEqual({
      pipelineGraphId: PIPELINE_ID,
      pipelineRunId: RUN_ID,
      nodeKey: "e2e",
      folder: "/traces",
    });
    expect(stdout).toContain(`/runs/${PIPELINE_ID}/3f9a/e2e/traces is empty.`);
  });

  test("an unknown /runs segment names the folder to list", async () => {
    const { run } = setup(() => ({ body: { items: [], nextAfter: null } }));

    const error = await rejection(run(["ls", "/runs/nope"]));

    expect((error as CliError).code).toBe("file_not_found");
    expect(error.message).toContain('Nothing named "nope" in /runs.');
  });
});

describe("scarn files put", () => {
  const uploadReplies = (sent: Sent): Reply => {
    if (sent.path === `${BASE}/files/uploads`) {
      return {
        body: {
          uploadId: "u1",
          uploadUrl: "https://bucket.test/put",
          expiresInSeconds: 900,
        },
      };
    }
    if (sent.path === `${BASE}/files/uploads/u1/record`) {
      return {
        body: file("/reports/weekly.md", { revision: 1, sizeBytes: 5 }),
      };
    }
    return problem(404, { code: "FILES_NOT_FOUND", detail: "No file." });
  };

  test("without --overwrite creates only, with ifRevision 0", async () => {
    const { sent, uploads, run } = setup(uploadReplies, {
      local: { "weekly.md": "hello" },
    });

    const stdout = await run(["put", "weekly.md", "/reports/weekly.md"]);

    expect(sent.map((call) => call.path)).toEqual([
      `${BASE}/files/uploads`,
      `${BASE}/files/uploads/u1/record`,
    ]);
    expect(sent[0]?.body).toEqual({
      path: "/reports/weekly.md",
      sizeBytes: 5,
      ifRevision: 0,
    });
    expect(sent[1]?.body).toEqual({ sizeBytes: 5 });
    expect(uploads).toEqual([{ url: "https://bucket.test/put", bytes: 5 }]);
    expect(stdout).toBe("Wrote /reports/weekly.md (revision 1, 5 B).\n");
  });

  test("refuses to replace an existing file and suggests --overwrite", async () => {
    const { uploads, run } = setup(
      () =>
        problem(409, {
          code: "FILES_REVISION_CONFLICT",
          detail: "exists",
          meta: { path: "/reports/weekly.md", expected: 0, actual: 3 },
        }),
      { local: { "weekly.md": "hello" } },
    );

    const error = await rejection(
      run(["put", "weekly.md", "/reports/weekly.md"]),
    );

    expect((error as CliError).code).toBe("file_exists");
    expect(error.message).toBe(
      "/reports/weekly.md already exists. Pass --overwrite to replace it.",
    );
    expect(uploads).toEqual([]);
  });

  test("--overwrite reads the current revision and writes against it", async () => {
    const { sent, run } = setup(
      (call) =>
        call.path === `${BASE}/files/item`
          ? { body: file("/reports/weekly.md", { revision: 3 }) }
          : uploadReplies(call),
      { local: { "weekly.md": "hello" } },
    );

    await run(["put", "weekly.md", "/reports/weekly.md", "--overwrite"]);

    expect(query(sent[0])).toEqual({ path: "/reports/weekly.md" });
    expect(sent[1]?.body).toEqual({
      path: "/reports/weekly.md",
      sizeBytes: 5,
      ifRevision: 3,
    });
  });

  test("--overwrite on a new path writes with ifRevision 0", async () => {
    const { sent, run } = setup(uploadReplies, {
      local: { "weekly.md": "hello" },
    });

    await run(["put", "weekly.md", "/reports/weekly.md", "--overwrite"]);

    expect(sent[1]?.body).toMatchObject({ ifRevision: 0 });
  });
});

describe("scarn files get", () => {
  test("downloads a run output through its artifact", async () => {
    const { sent, downloads, run } = setup(({ path, query: q }) => {
      if (path.endsWith("/download-url")) {
        return {
          body: {
            url: "https://bucket.test/trace.zip",
            sizeBytes: 5,
            contentType: null,
            relativeStorePath: "trace.zip",
          },
        };
      }
      const params = Object.fromEntries(new URLSearchParams(q));
      const items =
        params["taskRunId"] !== undefined
          ? [
              {
                type: "output",
                name: "trace.zip",
                path: "/trace.zip",
                artifactId: ARTIFACT_ID,
                taskRunId: TASK_RUN_ID,
                relativeStorePath: "trace.zip",
                sizeBytes: 5,
                contentType: null,
                kind: "playwright-trace",
                createdAt: "2026-12-20T14:10:00.000Z",
                updatedAt: "2026-12-20T14:10:00.000Z",
                expiresAt: "2027-01-19T14:10:00.000Z",
                expired: false,
                bundle: null,
              },
            ]
          : params["taskId"] !== undefined
            ? [
                {
                  type: "taskRun",
                  name: "2026-12-20 14:05 · 00cc",
                  taskRunId: TASK_RUN_ID,
                  startedAt: "2026-12-20T14:05:00.000Z",
                  shortId: "00cc",
                  updatedAt: "2026-12-20T14:10:00.000Z",
                  outputCount: 1,
                },
              ]
            : params["pipelineGraphId"] === "other"
              ? [
                  {
                    type: "task",
                    name: "Fix it",
                    taskId: "0196a000-0000-7000-8000-0000000000ee",
                    updatedAt: "2026-12-20T14:10:00.000Z",
                    outputCount: 1,
                  },
                ]
              : [
                  {
                    type: "other",
                    name: "Other",
                    updatedAt: "2026-12-20T14:10:00.000Z",
                    outputCount: 1,
                  },
                ];
      return { body: { items, nextAfter: null } };
    });

    await run([
      "get",
      "/runs/Other/Fix it/00cc/trace.zip",
      "--out",
      "/nonexistent-dir-scarn-test/trace.zip",
    ]);

    expect(sent.at(-1)?.path).toBe(
      `/api/task-runs/${TASK_RUN_ID}/artifacts/${ARTIFACT_ID}/download-url`,
    );
    expect(downloads).toEqual([
      {
        url: "https://bucket.test/trace.zip",
        outPath: "/nonexistent-dir-scarn-test/trace.zip",
      },
    ]);
  });
});

describe("scarn files rm", () => {
  test("asks first and deletes nothing when declined", async () => {
    const { sent, asked, run } = setup(() => ({ body: {} }));

    const stdout = await run(["rm", "/a.md"]);

    expect(asked).toEqual(["Delete /a.md?"]);
    expect(sent).toEqual([]);
    expect(stdout).toBe("Nothing deleted.\n");
  });

  test("--yes deletes every path and names the ones without a file", async () => {
    const { sent, run } = setup(() => ({
      body: { deleted: ["/a.md"], bytesFreed: 2048 },
    }));

    const stdout = await run(["rm", "a.md", "/b.md", "--yes"]);

    expect(sent[0]?.body).toEqual({ paths: ["/a.md", "/b.md"] });
    expect(stdout).toBe("Deleted 1 file, freed 2 KiB.\nNo file at /b.md.\n");
  });
});

describe("scarn files mv", () => {
  test("posts from and to, normalized", async () => {
    const { sent, run } = setup(() => ({
      body: { moved: [{ id: "x", from: "/a.md", to: "/b/a.md" }] },
    }));

    const stdout = await run(["mv", "a.md", "/b/a.md"]);

    expect(sent[0]?.body).toEqual({ from: "/a.md", to: "/b/a.md" });
    expect(stdout).toBe("Moved /a.md to /b/a.md (1 file).\n");
  });
});
