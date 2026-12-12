import { describe, expect, test } from "bun:test";
import { buildPipelineBuilderUrl } from "../src/lib/init-builder-link";
import {
  WORKER_NEEDS_AI_LINE,
  WORKER_SKIPPED_LINE,
  runInitWorkerStep,
  type InitWorkerPorts,
} from "../src/lib/init-worker-step";
import { createReporterRecorder as createRecorder } from "./utils";

/**
 * `init` starts the worker for the linked project after the AI step, and ends
 * on a link to the pipeline builder.
 */

function fakePorts(start: InitWorkerPorts["startWorker"]): {
  ports: InitWorkerPorts;
  starts: () => number;
} {
  let count = 0;
  return {
    ports: {
      machineName: () => "connor-mbp",
      startWorker: () => {
        count += 1;
        return start();
      },
    },
    starts: () => count,
  };
}

describe("runInitWorkerStep", () => {
  test("starts the worker and names the machine", async () => {
    const { reporter, calls, tasks } = createRecorder();
    const { ports, starts } = fakePorts(() => Promise.resolve({ error: null }));

    const result = await runInitWorkerStep({
      worker: true,
      aiConnected: true,
      reporter,
      ports,
    });

    expect(result).toEqual({ status: "running", machineName: "connor-mbp" });
    expect(starts()).toBe(1);
    expect(tasks.map((task) => task.message)).toContain(
      "Worker running on connor-mbp",
    );
    expect(calls.filter((call) => call.method === "warn")).toEqual([]);
  });

  test("--no-worker skips it", async () => {
    const { reporter, calls } = createRecorder();
    const { ports, starts } = fakePorts(() => Promise.resolve({ error: null }));

    const result = await runInitWorkerStep({
      worker: false,
      aiConnected: true,
      reporter,
      ports,
    });

    expect(result).toEqual({ status: "skipped" });
    expect(starts()).toBe(0);
    expect(calls).toContainEqual({
      method: "info",
      message: WORKER_SKIPPED_LINE,
    });
  });

  test("still starts without an AI provider, and says it can't run tasks yet", async () => {
    const { reporter, calls } = createRecorder();
    const { ports, starts } = fakePorts(() => Promise.resolve({ error: null }));

    await runInitWorkerStep({
      worker: true,
      aiConnected: false,
      reporter,
      ports,
    });

    expect(starts()).toBe(1);
    expect(calls).toContainEqual({
      method: "warn",
      message: WORKER_NEEDS_AI_LINE,
    });
  });

  test("a worker that won't start is reported, not thrown", async () => {
    const { reporter, calls } = createRecorder();
    const { ports } = fakePorts(() =>
      Promise.reject(new Error("Worker instance default did not start.")),
    );

    const result = await runInitWorkerStep({
      worker: true,
      aiConnected: true,
      reporter,
      ports,
    });

    expect(result).toEqual({ status: "failed" });
    expect(calls.some((call) => call.message.includes("scarn work"))).toBe(
      true,
    );
  });
});

describe("buildPipelineBuilderUrl", () => {
  test("links the project's builder with ?welcome=1", () => {
    expect(
      buildPipelineBuilderUrl({
        appUrl: "https://scarn.dev",
        project: "connor/voc-viewer",
      }),
    ).toBe("https://scarn.dev/connor/voc-viewer/pipelines/new?welcome=1");
  });
});
