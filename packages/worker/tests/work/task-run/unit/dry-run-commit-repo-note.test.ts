/**
 * Both dry-run entry points say that a `commit` step was not rehearsed on its
 * commit. The step's only MCP server is managed, so its startup is probed
 * server-side and nothing launches.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { saveAuthProfile, setHomeDirForTests } from "@scarn/sdk/defaults";
import type { StepDefinitionForDryRun } from "../../../../src/work/task-run/application/fetch-dry-run-definitions";
import { COMMIT_REPO_DRY_RUN_NOTE } from "../../../../src/work/task-run/application/render-base-branch";
import { runPipelineHealthChecksDryRun } from "../../../../src/work/task-run/application/run-pipeline-health-checks-dry-run";
import { runWorkDryRun } from "../../../../src/work/task-run/application/run-work-dry-run";

const USER_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe0a1";
const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe004";
const STEP_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe005";
const PIPELINE_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe006";
const API_TOKEN = [
  { alg: "EdDSA" },
  { exp: Math.floor(Date.now() / 1000) + 900, jti: "jwt-1" },
]
  .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
  .concat("sig")
  .join(".");

const STEP: StepDefinitionForDryRun = {
  id: STEP_ID,
  key: "test",
  name: "Test",
  kind: "user_defined",
  environment: null,
  repo: { mode: "commit", sha: "{{input.sha}}", gitCredentials: "auto" },
  resultSchemaJson: null,
  opencodeMcpJson: {
    docs: { type: "ref", name: "notion", auth: { connection: "notion" } },
  },
  healthChecksJson: null,
};

const RESPONSES: Record<string, object> = {
  "/api/auth/token": { token: API_TOKEN },
  "/api/auth/get-session": {
    user: { id: USER_ID },
    session: { id: "session", userId: USER_ID },
  },
  [`/api/projects/${PROJECT_ID}`]: { gitUrl: "https://git.test/repo.git" },
  [`/api/step-definitions/${STEP_ID}`]: STEP,
  [`/api/pipeline-definitions/${PIPELINE_ID}`]: {
    currentVersion: {
      definition: {
        start: { to: "test" },
        nodes: { test: { kind: "step", step: STEP.key } },
      },
      steps: [{ stepKey: STEP.key, stepDefinitionId: STEP_ID }],
    },
  },
  [`/api/projects/${PROJECT_ID}/mcp-connections`]: [
    { id: "connection", name: "notion", state: "ready" },
  ],
  [`/api/projects/${PROJECT_ID}/mcp-connections/connection/tools`]: {
    tools: [{ name: "search", inputSchema: {} }],
  },
};

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let configHome: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const body = RESPONSES[new URL(request.url).pathname];
      return body
        ? Response.json(body)
        : Response.json({ message: "not stubbed" }, { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${String(server.port)}`;
});

afterAll(async () => {
  await server.stop(true);
});

beforeEach(() => {
  configHome = mkdtempSync(join(tmpdir(), "scarn-dry-run-commit-"));
  setHomeDirForTests(configHome);
  saveAuthProfile(baseUrl, { accessToken: "session-token", userId: USER_ID });
});

afterEach(() => {
  setHomeDirForTests(undefined);
  rmSync(configHome, { recursive: true, force: true });
});

describe("dry runs of a commit step", () => {
  test("runWorkDryRun reports the note", async () => {
    const report = await runWorkDryRun({
      projectId: PROJECT_ID,
      baseUrl,
      stepDefinitionId: STEP_ID,
    });
    expect(report).toMatchObject({
      ok: true,
      baseBranchNote: COMMIT_REPO_DRY_RUN_NOTE,
    });
  });

  test("runPipelineHealthChecksDryRun reports the note on the step", async () => {
    const report = await runPipelineHealthChecksDryRun({
      projectId: PROJECT_ID,
      baseUrl,
      pipelineDefinitionId: PIPELINE_ID,
    });
    expect(report).toMatchObject({
      ok: true,
      launchCount: 0,
      steps: [{ stepKey: "test", baseBranchNote: COMMIT_REPO_DRY_RUN_NOTE }],
    });
  });
});
