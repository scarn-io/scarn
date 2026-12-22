import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { CliError } from "../src/lib/cli-error";
import { rejection } from "./action-harness";
import {
  ARTIFACT_ID,
  BASE,
  file,
  PIPELINE_ID,
  query,
  RUN_ID,
  setup,
  TASK_RUN_ID,
} from "./files-harness";

setDefaultTimeout(15_000);

const runHit = (expired: boolean) => ({
  type: "output",
  id: ARTIFACT_ID,
  name: "trace.zip",
  path: "/e2e/trace.zip",
  relativeStorePath: "e2e/trace.zip",
  taskRunId: TASK_RUN_ID,
  sizeBytes: 10,
  contentType: "application/zip",
  kind: "playwright-trace",
  createdAt: "2026-12-18T09:05:00.000Z",
  updatedAt: "2026-12-18T09:05:00.000Z",
  expiresAt: "2027-01-18T09:05:00.000Z",
  expired,
  area: "runs",
  runsPath: "/runs/nightly/2026-12-18 09:05 · 3f9a/test/e2e/trace.zip",
  place: {
    kind: "step",
    pipelineName: "nightly",
    runStartedAt: "2026-12-18T09:05:00.000Z",
    runShortId: "3f9a",
    nodeKey: "test",
  },
  location: {
    pipelineGraphId: PIPELINE_ID,
    pipelineRunId: RUN_ID,
    nodeKey: "test",
    folder: "/e2e",
  },
  match: { in: "path" },
});

describe("scarn files find", () => {
  test("prints each hit's full path and content snippets, following pages", async () => {
    const { sent, run } = setup((call) =>
      query(call)["after"] === undefined
        ? {
            body: {
              items: [
                {
                  ...file("/reports/trace-notes.md"),
                  area: "files",
                  match: { in: "path" },
                },
                {
                  ...file("/notes/q4.md"),
                  area: "files",
                  match: {
                    in: "content",
                    snippet: "attach the trace from the nightly run",
                  },
                },
              ],
              nextAfter: "next",
            },
          }
        : { body: { items: [runHit(true)], nextAfter: null } },
    );

    const stdout = await run(["find", " trace ", "--scope", "all"]);

    expect(sent.map((call) => call.path)).toEqual([
      `${BASE}/files/search`,
      `${BASE}/files/search`,
    ]);
    expect(query(sent[0])).toEqual({ q: "trace", scope: "all", limit: "200" });
    expect(query(sent[1])["after"]).toBe("next");
    expect(stdout).toBe(
      [
        "/reports/trace-notes.md",
        "/notes/q4.md",
        "    attach the trace from the nightly run",
        "/runs/nightly/2026-12-18 09:05 · 3f9a/test/e2e/trace.zip  (expired)",
        "",
      ].join("\n"),
    );
  });

  test("says when nothing matches", async () => {
    const { run } = setup(() => ({ body: { items: [], nextAfter: null } }));

    expect(await run(["find", "zzz", "--scope", "runs"])).toBe(
      'Nothing matches "zzz".\n',
    );
  });

  test("refuses a one-character search without calling the API", async () => {
    const { sent, run } = setup(() => ({ body: {} }));

    const error = (await rejection(run(["find", "a"]))) as CliError;

    expect(error.code).toBe("invalid_usage");
    expect(sent).toEqual([]);
  });
});
