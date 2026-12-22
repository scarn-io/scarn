import { describe, expect, test } from "bun:test";
import {
  filesViewQuery,
  formatRunFolderName,
  parseFilesView,
  runOutputsQuery,
  type RunsLocation,
} from "./files-location";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { resolveRunsLabels } from "./files-crumbs";
import { expiryLabel } from "./files-rows";

const GRAPH = "0198f2c4-0000-7000-8000-0000000000a1";
const RUN = "0198f2c4-0000-7000-8000-0000000000b2";

describe("parseFilesView", () => {
  test("defaults to the root, sorted by name", () => {
    expect(parseFilesView({})).toEqual({
      location: { area: "project", path: "/" },
      sort: "name",
      q: "",
      kind: null,
    });
  });

  test("normalizes the path and keeps the kind filter", () => {
    const view = parseFilesView({
      path: "/reports//weekly/",
      kind: "image",
      sort: "modified",
    });
    expect(view).toEqual({
      location: { area: "project", path: "/reports/weekly" },
      sort: "modified",
      q: "",
      kind: "image",
    });
    expect(filesViewQuery(view)).toBe(
      "path=%2Freports%2Fweekly&sort=modified&kind=image",
    );
  });

  test("a search, which covers the whole project, drops the kind filter", () => {
    const view = parseFilesView({ path: "/reports", q: " q4 ", kind: "image" });
    expect(view.q).toBe("q4");
    expect(view.kind).toBeNull();
    expect(filesViewQuery(view)).toBe("path=%2Freports&q=q4");
  });

  test("sorts /runs newest first by default and searches from there too", () => {
    const view = parseFilesView({ path: "/runs", q: "x", kind: "image" });
    expect(view.sort).toBe("modified");
    expect(view.q).toBe("x");
    expect(view.kind).toBeNull();
    expect(filesViewQuery({ ...view, q: "" })).toBe("path=%2Fruns");
    expect(filesViewQuery({ ...view, q: "", sort: "name" })).toBe(
      "path=%2Fruns&sort=name",
    );
  });

  test("reads /runs ids and drops ids whose parent is missing", () => {
    const view = parseFilesView({
      path: "/runs",
      pipeline: GRAPH,
      step: "build",
      folder: "/a",
    });
    expect(view.location).toMatchObject({
      area: "runs",
      pipeline: GRAPH,
      run: null,
      step: null,
      folder: "/",
    });
  });

  test("round-trips a step folder and builds its API query", () => {
    const params = {
      path: "/runs",
      pipeline: GRAPH,
      run: RUN,
      step: "e2e",
      folder: "/traces",
    };
    const view = parseFilesView(params);
    expect(
      Object.fromEntries(new URLSearchParams(filesViewQuery(view))),
    ).toEqual(params);
    expect(runOutputsQuery(view.location as RunsLocation)).toEqual({
      pipelineGraphId: parseUuidV7(GRAPH),
      pipelineRunId: RUN,
      nodeKey: "e2e",
      folder: "/traces",
    });
  });
});

describe("run folder names", () => {
  test("show the start time in the viewer's time zone", () => {
    const startedAt = new Date(2026, 11, 3, 7, 5).toISOString();
    expect(formatRunFolderName(startedAt, "ab12")).toBe(
      "2026-12-03 07:05 · ab12",
    );
  });

  test("label breadcrumb ids from the level above, falling back to a short id", async () => {
    const labels = await resolveRunsLabels(
      {
        area: "runs",
        pipeline: GRAPH,
        run: RUN,
        step: null,
        task: null,
        taskRun: null,
        folder: "/",
      },
      (query) =>
        Promise.resolve(
          "pipelineGraphId" in query
            ? []
            : [
                {
                  type: "pipeline",
                  name: "nightly-e2e",
                  key: "nightly-e2e",
                  pipelineGraphId: parseUuidV7(GRAPH),
                  updatedAt: "2026-12-01T00:00:00.000Z",
                  outputCount: 1,
                },
              ],
        ),
    );
    expect(labels).toEqual({ pipeline: "nightly-e2e" });
  });
});

describe("expiryLabel", () => {
  const now = Date.parse("2026-12-01T00:00:00.000Z");
  test.each([
    ["2026-12-04T12:00:00.000Z", false, "expires in 3 days"],
    ["2026-12-02T06:00:00.000Z", false, "expires in 1 day"],
    ["2026-12-01T06:00:00.000Z", false, "expires today"],
    ["2026-11-01T00:00:00.000Z", true, "Expired"],
  ])("%s → %s", (expiresAt, expired, label) => {
    expect(expiryLabel(expiresAt, expired, now)).toBe(label);
  });
});
