import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasReporterLine, runCli } from "./utils";

// Spawns the CLI from source; under a loaded machine that overruns bun's 5s default.
setDefaultTimeout(15_000);

const PROJECT_ID = "0196a000-0000-7000-8000-000000000001";
const PIPELINE_ID = "0196a000-0000-7000-8000-0000000000d1";
const WORK_ITEM_ID = "0196a000-0000-7000-8000-0000000000aa";
const RUN_ID = "0196a000-0000-7000-8000-0000000000e1";

type JsonBody = Record<string, unknown> | readonly unknown[];

/** The body `scarn pipelines run` posts to start a run. */
type StartRunBody = {
  projectId: string;
  pipelineDefinitionId: string;
  workItemId?: string;
  input?: Record<string, unknown>;
};

const json = (body: JsonBody, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Just enough of the API for `scarn pipelines run`. */
async function handle(req: Request, bodies: StartRunBody[]): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (path === "/api/auth/get-session") {
    return json({
      session: { id: "s", userId: "u", expiresAt: "2099-01-01T00:00:00Z" },
      user: { id: "u", email: "dev@example.com", name: "Dev" },
    });
  }
  if (path === "/api/projects/resolve") {
    return json({ id: PROJECT_ID });
  }
  if (path === `/api/projects/${PROJECT_ID}/pipeline-definitions`) {
    return json([{ id: PIPELINE_ID, key: "triage" }]);
  }
  if (req.method === "POST" && path === "/api/pipeline-executions") {
    const body = (await req.json()) as StartRunBody;
    bodies.push(body);
    if (body.input?.["company"] === 7) {
      return json(
        {
          type: "about:blank",
          title: "Unprocessable",
          status: 422,
          detail: `The input doesn't fit pipeline "triage": 7 doesn't fit input "company" (string)`,
          code: "PIPELINE_RUN_INPUT_INVALID",
        },
        422,
      );
    }
    return json({
      id: RUN_ID,
      workItemId: body.workItemId ?? null,
      workItemTitle: body.workItemId === undefined ? "" : "Fix the bug",
    });
  }
  return json({ title: "Not found", status: 404, type: "about:blank" }, 404);
}

describe("scarn pipelines run", () => {
  let server: ReturnType<typeof Bun.serve>;
  let home: string;
  let baseUrl: string;
  const bodies: StartRunBody[] = [];

  beforeAll(() => {
    server = Bun.serve({ port: 0, fetch: (req) => handle(req, bodies) });
    baseUrl = `http://localhost:${String(server.port)}`;
    home = mkdtempSync(join(tmpdir(), "scarn-pipelines-run-home-"));
    mkdirSync(join(home, ".scarn"));
    writeFileSync(
      join(home, ".scarn", "auth.jsonc"),
      JSON.stringify({ profiles: { [baseUrl]: { accessToken: "tok" } } }),
    );
    writeFileSync(join(home, "input.json"), '{ "company": "Initech" }\n');
  });

  afterAll(() => {
    void server.stop(true);
    rmSync(home, { recursive: true, force: true });
  });

  const run = (args: string[]) => {
    bodies.length = 0;
    return runCli(
      [
        "pipelines",
        "run",
        "triage",
        "--project",
        "acme/app",
        "--base-url",
        baseUrl,
        ...args,
      ],
      { cwd: home, env: { HOME: home, SCARN_TELEMETRY_DISABLED: "1" } },
    );
  };

  test("starts a run with no work item and no input", async () => {
    const result = await run([]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(`${RUN_ID}\n`);
    expect(bodies).toEqual([
      { projectId: PROJECT_ID, pipelineDefinitionId: PIPELINE_ID },
    ]);
    expect(
      hasReporterLine(
        result.stderr,
        `Queued run ${RUN_ID} of "triage" (the active version).`,
      ),
    ).toBe(true);
  });

  test("--input takes inline JSON, alongside --work-item-id", async () => {
    const result = await run([
      "--work-item-id",
      WORK_ITEM_ID,
      "--input",
      '{"company":"Initech","limit":3}',
    ]);

    expect(result.exitCode).toBe(0);
    expect(bodies).toEqual([
      {
        projectId: PROJECT_ID,
        pipelineDefinitionId: PIPELINE_ID,
        workItemId: WORK_ITEM_ID,
        input: { company: "Initech", limit: 3 },
      },
    ]);
    expect(hasReporterLine(result.stderr, 'on "Fix the bug"')).toBe(true);
  });

  test("--input @file reads the JSON from a file", async () => {
    const result = await run(["--input", "@input.json"]);

    expect(result.exitCode).toBe(0);
    expect(bodies).toEqual([
      {
        projectId: PROJECT_ID,
        pipelineDefinitionId: PIPELINE_ID,
        input: { company: "Initech" },
      },
    ]);
  });

  test("--input that isn't a JSON object fails before calling the API", async () => {
    for (const input of ["{not json", "[1, 2]", "@missing.json"]) {
      const result = await run(["--input", input]);

      expect(result.exitCode).not.toBe(0);
      expect(bodies).toEqual([]);
      expect(result.stderr).toContain("--input");
    }
  });

  test("input the pipeline rejects reports the server's reason", async () => {
    const result = await run(["--input", '{"company":7}']);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain(`7 doesn't fit input "company"`);
  });
});
