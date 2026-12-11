import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { pullPipelineDefinitions } from "../../../../src/pipelines/pipeline-definitions/application/pull-pipeline-definitions";

/**
 * A fake for the `fetch` `pullPipelineDefinitions` hands to every SDK client,
 * answering its GET requests keyed by URL substring.
 */
function mockFetch(responses: { steps?: unknown[]; pipelines?: unknown[] }): {
  calls: string[];
  fetch: (input: RequestInfo | URL) => Promise<Response>;
} {
  const calls: string[] = [];
  // eslint-disable-next-line local/no-unknown-parameter-type -- test helper serializes arbitrary JSON fixtures
  const json = (body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

  const fetch = (input: RequestInfo | URL) => {
    const url =
      input instanceof Request
        ? input.url
        : typeof input === "string"
          ? input
          : input.href;
    calls.push(url);
    if (url.includes("/step-definitions")) {
      return json(responses.steps ?? []);
    }
    return json(responses.pipelines ?? []);
  };

  return { calls, fetch };
}

const noopLogger = { info: () => undefined, warn: () => undefined };

describe("pullPipelineDefinitions", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "pull-pipeline-definitions-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  test("writes steps.ts and doesn't fetch work-item field options", async () => {
    const { calls, fetch } = mockFetch({
      steps: [
        {
          id: "step-1",
          projectId: "project-1",
          key: "triage",
          name: "Triage",
          description: null,
          prompt: "Triage it",
          version: 1,
          kind: "user_defined",
          environment: null,
          repo: {
            mode: "readOnly",
            gitCredentials: "none",
            baseBranch: null,
          },
          inputSchemaJson: null,
          resultSchemaJson: { type: "object", properties: {} },
          opencodeMcpJson: null,
          healthChecksJson: null,
        },
      ],
      pipelines: [],
    });

    const result = await pullPipelineDefinitions({
      projectId: "project-1",
      baseUrl: "https://api.test",
      fetch,
      logger: noopLogger,
      dir,
      sdkVersion: "0.0.0",
    });

    expect(result).toEqual({ stepFiles: 1, pipelineFiles: 0 });
    expect(existsSync(path.join(dir, "steps.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "work-item-fields.ts"))).toBe(false);
    expect(calls.some((url) => url.includes("/work-item-field-options"))).toBe(
      false,
    );
  });

  test("writes nothing when there are no steps or pipelines at all", async () => {
    const { fetch } = mockFetch({ steps: [], pipelines: [] });

    const result = await pullPipelineDefinitions({
      projectId: "project-1",
      baseUrl: "https://api.test",
      fetch,
      logger: noopLogger,
      dir,
      sdkVersion: "0.0.0",
    });

    expect(result).toEqual({ stepFiles: 0, pipelineFiles: 0 });
    expect(existsSync(path.join(dir, "steps.ts"))).toBe(false);
  });
});
