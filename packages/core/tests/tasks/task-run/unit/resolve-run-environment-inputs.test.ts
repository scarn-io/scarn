import { describe, expect, test } from "bun:test";
import { resolveRunEnvironment } from "@scarn/core/tasks/task-run/application/task-run-worker-context-environment";

const content = { description: "v1" } as never;
const run = {
  id: "run-1",
  projectId: "project-1",
  environmentVersionId: null,
} as never;

const depsWithLatest = {
  environmentRepo: {
    findVersionById: () => Promise.resolve(null),
    findLiveWithLatestVersionByName: () =>
      Promise.resolve({
        latestVersion: { id: "version-1", version: 1, content },
      } as never),
  },
  taskRunRepo: { pinEnvironmentVersion: () => Promise.resolve("version-1") },
} as never;

const depsWithPinned = {
  environmentRepo: {
    findVersionById: () =>
      Promise.resolve({
        environment: {
          name: "browser",
          projectId: "project-1",
          deletedAt: null,
        },
        version: { id: "version-2", version: 2, content },
      } as never),
    findLiveWithLatestVersionByName: () => Promise.resolve(null),
  },
  taskRunRepo: { pinEnvironmentVersion: () => Promise.resolve(null) },
} as never;

describe("resolveRunEnvironment input bindings", () => {
  test("passes the step's bindings to the worker with the latest version", async () => {
    const resolved = await resolveRunEnvironment(
      run,
      {
        kind: "named",
        name: "browser",
        inputs: { appUrl: "{{input.previewUrl}}" },
      },
      depsWithLatest,
    );
    expect(resolved).toEqual({
      kind: "named",
      name: "browser",
      version: 1,
      content,
      inputs: { appUrl: "{{input.previewUrl}}" },
    });
  });

  test("passes the step's bindings with the pinned version", async () => {
    const resolved = await resolveRunEnvironment(
      { ...(run as object), environmentVersionId: "version-2" } as never,
      { kind: "named", name: "browser", inputs: { locale: "en-GB" } },
      depsWithPinned,
    );
    expect(resolved).toMatchObject({
      version: 2,
      inputs: { locale: "en-GB" },
    });
  });

  test("leaves out inputs when the step binds none", async () => {
    const resolved = await resolveRunEnvironment(
      run,
      { kind: "named", name: "browser", inputs: {} },
      depsWithLatest,
    );
    expect(resolved).not.toHaveProperty("inputs");
  });
});
