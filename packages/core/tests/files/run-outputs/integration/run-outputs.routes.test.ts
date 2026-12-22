import { describe, expect, test } from "bun:test";
import { createRunOutputsSeeder } from "./run-outputs-test-support";
import { movableClock } from "../../project-file/integration/project-file-test-support";
import {
  createFilesRoutesHarness,
  FILES_ROUTES_BASE_URL as baseUrl,
} from "../../project-file/integration/project-file-routes-test-support";

/** `GET /projects/:projectId/run-outputs`, called as a person. */
describe("run outputs route", () => {
  const { clock } = movableClock(new Date("2031-09-01T00:00:00.000Z"));
  const { call, newOwnerProject } = createFilesRoutesHarness(clock);

  test("run outputs list each level and page with an opaque nextAfter", async () => {
    const runs = await newOwnerProject("runs", "unlimited");
    const seed = createRunOutputsSeeder(runs.projectId);
    const graph = await seed.pipeline("Weekly report");
    const runId = await seed.pipelineRun(
      graph,
      new Date("2031-08-30T09:00:00Z"),
    );
    const build = await seed.taskRun({
      visit: { pipelineRunId: runId, nodeKey: "build" },
    });
    for (const name of ["a.csv", "b.csv", "c.csv"]) {
      await seed.artifact(
        build.taskRunId,
        `out/${name}`,
        new Date("2031-08-30T09:05:00Z"),
      );
    }
    const chat = await seed.taskRun({ name: "Ask" });
    await seed.artifact(
      chat.taskRunId,
      "answer.md",
      new Date("2031-08-30T10:00:00Z"),
    );
    const runOutputs = (query: string) =>
      call(
        "GET",
        `${baseUrl}/projects/${runs.projectId}/run-outputs${query}`,
        runs.headers,
      );

    const top = await runOutputs("");
    expect(top.status).toBe(200);
    expect(
      (top.body["items"] as { type: string }[]).map((item) => item.type),
    ).toEqual(["pipeline", "other"]);

    const step = `?pipelineGraphId=${graph.pipelineGraphId}&pipelineRunId=${runId}&nodeKey=build&folder=/out`;
    const first = await runOutputs(`${step}&limit=2`);
    expect(first.status).toBe(200);
    expect(
      (first.body["items"] as { name: string }[]).map((item) => item.name),
    ).toEqual(["a.csv", "b.csv"]);
    const nextAfter = first.body["nextAfter"];
    expect(typeof nextAfter).toBe("string");
    const second = await runOutputs(
      `${step}&limit=2&after=${String(nextAfter)}`,
    );
    expect(
      (second.body["items"] as { name: string }[]).map((item) => item.name),
    ).toEqual(["c.csv"]);
    expect(second.body["nextAfter"]).toBeNull();

    const other = await runOutputs(
      `?pipelineGraphId=other&taskId=${chat.taskId}&taskRunId=${chat.taskRunId}`,
    );
    expect(other.status).toBe(200);
    expect(other.body["items"]).toMatchObject([
      { type: "output", name: "answer.md", taskRunId: chat.taskRunId },
    ]);

    const badCursor = await runOutputs("?after=%7B%7D");
    expect(badCursor.status).toBe(422);
    expect(badCursor.body).toMatchObject({ code: "FILES_INVALID_CURSOR" });
  });
});
