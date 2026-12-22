import { expect, vi } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  STEP_BRIDGE_FILES_PATH_HEADER,
  STEP_BRIDGE_FILES_WRITE_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
} from "@scarn/sdk/contracts/step-bridge";
import { createCodeStepFilesClient } from "@scarn/sdk/definitions/steps";
import { FilesBridge } from "../../../../../src/runtime/mcp-bridge/application/files-bridge";
import { McpBridge } from "../../../../../src/runtime/mcp-bridge/application/mcp-bridge";
import { McpBridgeServer } from "../../../../../src/runtime/mcp-bridge/infra";
import type { TaskRunWorkItemsApiResponse } from "../../../../../src/work/task-run/contracts/process-project-work-types";
import { createFakePool } from "./fake-mcp-connection-pool";

/**
 * A step bridge serving only `/files/*` on loopback, with a fake API and a
 * loopback server standing in for object storage, for the files bridge
 * tests. Call {@link stopFilesBridge} after each test.
 */

export const TOKEN = "bridge-test-token-0123456789abcdef";
export const CLAIM_TOKEN = "claim-token-secret";
export const TASK_RUN_ID = "0190a000-0000-7000-8000-000000000001";
export const UPLOAD_ID = "0190a000-0000-7000-8000-0000000000aa";
export const MiB = 1024 * 1024;

type Answer = (input: Record<string, unknown>) => TaskRunWorkItemsApiResponse;
type Objects = Map<string, Uint8Array<ArrayBuffer>>;

export const FILE = {
  id: "0190a000-0000-7000-8000-000000000002",
  path: "/reports/a.csv",
  name: "a.csv",
  revision: 2,
  sizeBytes: 5,
  contentType: "text/csv",
  kind: "generic",
  createdAt: "2026-11-02T12:00:00.000Z",
  updatedAt: "2026-11-02T12:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: TASK_RUN_ID,
};

export const CURSOR = {
  type: "file",
  name: "a.csv",
  updatedAt: FILE.updatedAt,
};
export const ENCODED_CURSOR = Buffer.from(JSON.stringify(CURSOR)).toString(
  "base64url",
);

/** A loopback stand-in for object storage: records PUTs, serves GETs. */
function startObjectStore(objects: Objects = new Map()) {
  const puts: { key: string; headers: Headers; size: number }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const key = new URL(request.url).pathname;
      if (request.method === "PUT") {
        const body = new Uint8Array(await request.arrayBuffer());
        puts.push({ key, headers: request.headers, size: body.byteLength });
        objects.set(key, body);
        return new Response(null, { status: 200 });
      }
      const object = objects.get(key);
      if (object === undefined) return new Response("missing", { status: 404 });
      return new Response(object, {
        headers: { "content-type": "application/octet-stream" },
      });
    },
  });
  const url = (key: string) => `http://127.0.0.1:${String(server.port)}${key}`;
  return { server, puts, objects, url };
}

type ObjectStore = ReturnType<typeof startObjectStore>;

function defaults(store: ObjectStore) {
  return {
    list: (): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: {
        folder: "/reports",
        items: [{ type: "file", ...FILE }],
        nextAfter: ENCODED_CURSOR,
      },
    }),
    stat: (): TaskRunWorkItemsApiResponse => ({ status: 200, body: FILE }),
    downloadUrl: (): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: { file: FILE, url: store.url("/obj/a"), expiresInSeconds: 60 },
    }),
    createUpload: (): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: {
        uploadId: UPLOAD_ID,
        uploadUrl: store.url("/obj/upload"),
        expiresInSeconds: 60,
      },
    }),
    record: (input: Record<string, unknown>): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: { ...FILE, sizeBytes: input["sizeBytes"] },
    }),
    move: (input: Record<string, unknown>): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: { moved: [{ id: FILE.id, from: input["from"], to: input["to"] }] },
    }),
    delete: (): TaskRunWorkItemsApiResponse => ({
      status: 200,
      body: { deleted: [FILE.path], bytesFreed: 5 },
    }),
  };
}

export type FakeAnswers = Partial<
  Record<keyof ReturnType<typeof defaults>, Answer>
>;

function mock(impl: Answer) {
  return vi.fn<
    (input: Record<string, unknown>) => Promise<TaskRunWorkItemsApiResponse>
  >((input) => Promise.resolve(impl(input)));
}

function fakeApi(store: ObjectStore, answers: FakeAnswers) {
  const all = { ...defaults(store), ...answers };
  return {
    listTaskRunFiles: mock(all.list),
    getTaskRunFile: mock(all.stat),
    getTaskRunFileDownloadUrl: mock(all.downloadUrl),
    createTaskRunFileUpload: mock(all.createUpload),
    recordTaskRunFileUpload: mock(all.record),
    moveTaskRunFiles: mock(all.move),
    deleteTaskRunFiles: mock(all.delete),
  };
}

/** The API's problem body for a refusal with `code` and `meta`. */
export const refusal =
  (status: number, code: string, meta = {}): Answer =>
  () => ({
    status,
    body: { title: "Refused", status, detail: `refused ${code}`, code, meta },
  });

let server: McpBridgeServer | null = null;
let objectStore: ObjectStore | null = null;
let tempDir: string | null = null;

export async function stopFilesBridge() {
  await server?.stop();
  server = null;
  await objectStore?.server.stop(true);
  objectStore = null;
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
}

export async function startFilesBridge(
  answers: FakeAnswers = {},
  options: { withFiles?: boolean; objects?: Objects } = {},
) {
  await stopFilesBridge();
  objectStore = startObjectStore(options.objects);
  tempDir = await mkdtemp(path.join(tmpdir(), "files-bridge-test-"));
  const api = fakeApi(objectStore, answers);
  const logger = {
    debug: vi.fn(),
    log: vi.fn<(scope: string, message: string, meta?: object) => void>(),
    error: vi.fn(),
  };
  const bridge = new McpBridge({
    servers: {},
    placement: { kind: "host", workspaceDir: "/workspace" },
    env: {},
    poolFactory: createFakePool(() => Promise.reject(new Error("no MCP calls")))
      .factory,
    signal: new AbortController().signal,
  });
  server = new McpBridgeServer({
    bridge,
    files:
      options.withFiles === false
        ? undefined
        : new FilesBridge({
            taskRunId: TASK_RUN_ID,
            claimToken: CLAIM_TOKEN,
            api,
            logger,
            tempDir,
          }),
    token: TOKEN,
    bindAddress: "127.0.0.1",
  });
  const baseUrl = `http://127.0.0.1:${String(await server.start())}`;
  return { baseUrl, api, logger, store: objectStore, tempDir };
}

export const postJson = (baseUrl: string, pathname: string, body: object) =>
  fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

/** Writes `body` at `/reports/a b.csv` through the bridge. */
export const write = (
  baseUrl: string,
  body: BodyInit,
  headers: Record<string, string> = {},
) =>
  fetch(`${baseUrl}${STEP_BRIDGE_FILES_WRITE_PATH}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      [STEP_BRIDGE_FILES_PATH_HEADER]: encodeURIComponent("/reports/a b.csv"),
      ...headers,
    },
    body,
  });

/** A stream of `size` bytes, made as it is read. */
export function generated(size: number, onPull?: (sent: number) => void) {
  const chunk = new Uint8Array(64 * 1024).fill(7);
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.(sent);
      if (sent >= size) {
        controller.close();
        return;
      }
      const n = Math.min(chunk.length, size - sent);
      sent += n;
      controller.enqueue(n === chunk.length ? chunk : chunk.subarray(0, n));
    },
  });
}

/** The SDK's `context.files`, pointed at the bridge. */
export const filesClient = (baseUrl: string) =>
  createCodeStepFilesClient(
    [{ resource: "files", action: "delete", path: "/reports" }],
    {
      env: { [STEP_BRIDGE_URL_ENV]: baseUrl, [STEP_BRIDGE_TOKEN_ENV]: TOKEN },
    },
  );

/** Asserts the task-log lines the bridge wrote, one pattern each. */
export function expectLogLines(
  logger: Awaited<ReturnType<typeof startFilesBridge>>["logger"],
  patterns: RegExp[],
) {
  const lines = logger.log.mock.calls.map((call) => call[1]);
  expect(lines).toHaveLength(patterns.length);
  patterns.forEach((pattern, index) => {
    expect(lines[index]).toMatch(pattern);
  });
}
