import { describe, expect, test } from "bun:test";
import { createRunOutputsSeeder } from "../../run-outputs/integration/run-outputs-test-support";
import { movableClock } from "../../project-file/integration/project-file-test-support";
import {
  createFilesRoutesHarness,
  FILES_ROUTES_BASE_URL as baseUrl,
} from "../../project-file/integration/project-file-routes-test-support";

/** `GET /projects/:projectId/files/search`, called as a person. */
describe("files search route", () => {
  const { clock } = movableClock(new Date("2031-09-01T00:00:00.000Z"));
  const { call, newOwnerProject } = createFilesRoutesHarness(clock);

  test("finds run outputs by path and pages with an opaque nextAfter", async () => {
    const project = await newOwnerProject("search", "unlimited");
    const seed = createRunOutputsSeeder(project.projectId);
    const chat = await seed.taskRun({ name: "Ask" });
    for (const [name, minute] of [
      ["report-a.md", "01"],
      ["report-b.md", "02"],
      ["notes.md", "03"],
    ] as const) {
      await seed.artifact(
        chat.taskRunId,
        name,
        new Date(`2031-08-30T10:${minute}:00Z`),
      );
    }
    const search = (query: string) =>
      call(
        "GET",
        `${baseUrl}/projects/${project.projectId}/files/search${query}`,
        project.headers,
      );

    const first = await search("?q=REPORT&limit=1");
    expect(first.status).toBe(200);
    expect(first.body["items"]).toMatchObject([
      {
        area: "runs",
        name: "report-b.md",
        location: { pipelineGraphId: "other", taskId: chat.taskId },
      },
    ]);
    const nextAfter = first.body["nextAfter"];
    expect(typeof nextAfter).toBe("string");
    const second = await search(`?q=REPORT&limit=1&after=${String(nextAfter)}`);
    expect(
      (second.body["items"] as { name: string }[]).map((item) => item.name),
    ).toEqual(["report-a.md"]);

    expect((await search("?q=r")).status).toBe(422);
    const badCursor = await search("?q=report&after=%7B%7D");
    expect(badCursor.status).toBe(422);
    expect(badCursor.body).toMatchObject({ code: "FILES_INVALID_CURSOR" });
  });
});
