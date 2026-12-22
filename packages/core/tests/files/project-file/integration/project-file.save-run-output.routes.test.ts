import { beforeAll, describe, expect, test } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { createRunOutputsSeeder } from "tests/files/run-outputs/integration/run-outputs-test-support";
import { movableClock } from "./project-file-test-support";
import {
  createFilesRoutesHarness,
  FILES_ROUTES_BASE_URL as baseUrl,
  type Headers,
} from "./project-file-routes-test-support";

/** `POST /files/saves`: Save to Files over HTTP, and the status of each refusal. */
describe("project files routes: save a run output", () => {
  const { clock } = movableClock(new Date("2031-10-01T00:00:00.000Z"));
  const harness = createFilesRoutesHarness(clock);
  const { call, newOwnerProject, objectStore } = harness;

  let projectId: UuidV7;
  let owner: Headers;
  let artifactId: UuidV7;
  let expiredId: UuidV7;
  let taskRunId: UuidV7;

  const save = (body: Record<string, unknown>, headers = owner) =>
    call("POST", `${baseUrl}/projects/${projectId}/files/saves`, headers, body);

  beforeAll(async () => {
    const setup = await newOwnerProject("saves", "unlimited");
    projectId = setup.projectId;
    owner = setup.headers;
    const seeder = createRunOutputsSeeder(projectId);
    ({ taskRunId } = await seeder.taskRun());
    artifactId = await seeder.artifact(taskRunId, "out/report.md", clock.now());
    expiredId = await seeder.artifact(taskRunId, "old.md", clock.now(), {
      expired: true,
    });
    await objectStore.putObject({
      key: `artifacts/${projectId}/${taskRunId}/out/report.md`,
      body: "# report",
    });
  });

  test("saves an artifact, then refuses a create-only save over it with 409", async () => {
    const saved = await save({ artifactId, destination: "/kept/" });
    expect(saved.status).toBe(200);
    expect(saved.body["files"]).toEqual([
      expect.objectContaining({
        path: "/kept/report.md",
        revision: 1,
        sizeBytes: 8,
        updatedByTaskRunId: taskRunId,
      }),
    ]);

    const again = await save({
      artifactId,
      destination: "/kept/report.md",
      ifRevision: 0,
    });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: "FILES_REVISION_CONFLICT",
      meta: { expected: 0, actual: 1 },
    });
  });

  test("refuses an expired output with 410 and a bad request with 422", async () => {
    const expired = await save({
      artifactId: expiredId,
      destination: "/old.md",
    });
    expect(expired.status).toBe(410);
    expect(expired.body["code"]).toBe("FILES_SOURCE_EXPIRED");

    const both = await save({
      artifactId,
      bundleId: artifactId,
      destination: "/x.md",
    });
    expect(both.status).toBe(422);

    const reserved = await save({ artifactId, destination: "/runs/x.md" });
    expect(reserved.status).toBe(422);
    expect(reserved.body["code"]).toBe("FILES_RESERVED_PATH");
  });

  test("a missing artifact is 404", async () => {
    const missing = await save({
      artifactId: "01900000-0000-7000-8000-000000000000",
      destination: "/x.md",
    });
    expect(missing.status).toBe(404);
  });
});
