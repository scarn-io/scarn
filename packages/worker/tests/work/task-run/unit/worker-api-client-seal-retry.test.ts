/**
 * The worker client retries completing, failing and yielding a run while the
 * server answers 409 `MANAGED_OPERATION_IN_FLIGHT` (a managed connection
 * call of the run not yet released), so a step whose last MCP call ends just
 * before it completes isn't lost to the race. Any other 409 still fails the
 * call at once.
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
import { parseUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import { isTaskRunCancelledResponse } from "../../../../src/work/task-run/application/task-run-cancelled-error";
import { createTaskPlaneWorkerClient } from "../../../../src/work/task-run/infra/worker-api-client";

const USER_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe0a1";
const TASK_ID = parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe003");

function apiToken(): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 900;
  return `${encode({ alg: "EdDSA" })}.${encode({ exp, jti: "jwt-1" })}.sig`;
}

const conflict = (code?: string) =>
  Response.json(
    { type: "about:blank", title: "Conflict", status: 409, code },
    { status: 409 },
  );

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let answers: Array<() => Response>;
let sealPaths: string[];
let sleeps: number[];
let fakeHome: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/auth/token") {
        return Response.json({ token: apiToken() });
      }
      sealPaths.push(path);
      return (answers.shift() ?? (() => Response.json({ ok: true })))();
    },
  });
  baseUrl = `http://127.0.0.1:${String(server.port)}`;
});

afterAll(async () => {
  await server.stop(true);
});

beforeEach(() => {
  answers = [];
  sealPaths = [];
  sleeps = [];
  fakeHome = mkdtempSync(join(tmpdir(), "scarn-worker-seal-retry-"));
  setHomeDirForTests(fakeHome);
  saveAuthProfile(baseUrl, { accessToken: "token-a", userId: USER_ID });
});

afterEach(() => {
  setHomeDirForTests(undefined);
  rmSync(fakeHome, { recursive: true, force: true });
});

const createClient = () =>
  createTaskPlaneWorkerClient(baseUrl, {
    resolveUserId: () => Promise.resolve(USER_ID),
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to fail");
}

const completion = {
  taskRunId: TASK_ID,
  claimToken: "claim",
  resultJson: { imported: 4 },
  errorJson: null,
  workBranch: null,
  createdFromBranch: null,
};

describe("createTaskPlaneWorkerClient seal retries", () => {
  test("retries a completion refused while a managed call is in flight", async () => {
    answers = [
      () => conflict("MANAGED_OPERATION_IN_FLIGHT"),
      () => conflict("MANAGED_OPERATION_IN_FLIGHT"),
    ];
    const client = await createClient();

    await client.completeTaskRun(completion);

    expect(sealPaths).toHaveLength(3);
    expect(new Set(sealPaths)).toEqual(
      new Set([`/api/task-runs/${TASK_ID}/completions`]),
    );
    expect(sleeps).toHaveLength(2);
  });

  test("retries a failure report refused while a token refresh is pending", async () => {
    answers = [() => conflict("MANAGED_CONNECTION_REFRESH_PENDING")];
    const client = await createClient();

    await client.failTaskRun({
      taskRunId: TASK_ID,
      claimToken: "claim",
      resultJson: null,
      errorJson: { message: "boom" },
    });

    expect(sealPaths).toHaveLength(2);
    expect(sleeps).toHaveLength(1);
  });

  test("fails at once on another 409, which still reads as a revoked claim", async () => {
    answers = [() => conflict()];
    const client = await createClient();

    const error = await captureError(client.completeTaskRun(completion));

    expect(isTaskRunCancelledResponse(error)).toBe(true);
    expect(sealPaths).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });
});
