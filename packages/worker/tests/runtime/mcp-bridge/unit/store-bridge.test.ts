/**
 * Unit tests for the step bridge's `/store/*` routes ({@link StoreBridge}
 * behind {@link McpBridgeServer}) over real HTTP on loopback with a fake API:
 * forwarding with the claim token, the relayed answers and refusals
 * (`code`, `failures`, `meta`), and the SDK's `context.store` reading them.
 */
import { afterEach, describe, expect, test, vi } from "bun:test";
import {
  STEP_BRIDGE_STORE_APPLY_PATH,
  STEP_BRIDGE_STORE_GET_PATH,
  STEP_BRIDGE_STORE_LIST_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
  stepBridgeErrorResponseSchema,
} from "@scarn/sdk/contracts/step-bridge";
import {
  createCodeStepStoreClient,
  StoreError,
} from "@scarn/sdk/definitions/steps";
import { McpBridge } from "../../../../src/runtime/mcp-bridge/application/mcp-bridge";
import { StoreBridge } from "../../../../src/runtime/mcp-bridge/application/store-bridge";
import { McpBridgeServer } from "../../../../src/runtime/mcp-bridge/infra";
import type { TaskRunWorkItemsApiResponse } from "../../../../src/work/task-run/contracts/process-project-work-types";
import { createFakePool } from "./helpers/fake-mcp-connection-pool";

const TOKEN = "bridge-test-token-0123456789abcdef";
const CLAIM_TOKEN = "claim-token-secret";
const TASK_RUN_ID = "0190a000-0000-7000-8000-000000000001";

type Answer = () => Promise<TaskRunWorkItemsApiResponse>;

const answer =
  (status: number, body: object): Answer =>
  () =>
    Promise.resolve({ status, body });

const ENTRY = {
  namespace: "cache",
  key: "cursor",
  value: { page: 3 },
  version: 2,
  sizeBytes: 10,
  expiresAt: null,
  updatedAt: "2026-11-02T12:00:00.000Z",
  updatedByUserId: null,
  updatedByTaskRunId: TASK_RUN_ID,
};

function fakeApi(
  answers: { get?: Answer; list?: Answer; apply?: Answer } = {},
) {
  return {
    getTaskRunStoreEntry: mockAnswer(
      answers.get ?? answer(200, { entry: ENTRY }),
    ),
    listTaskRunStoreEntries: mockAnswer(
      answers.list ?? answer(200, { items: [ENTRY], nextAfter: null }),
    ),
    applyTaskRunStoreWrites: mockAnswer(
      answers.apply ??
        answer(200, {
          written: [ENTRY],
          deleted: ["old"],
          delta: { entries: 0, bytes: 4 },
        }),
    ),
  };
}

function mockAnswer(impl: Answer) {
  return vi.fn<(input: object) => Promise<TaskRunWorkItemsApiResponse>>(impl);
}

let server: McpBridgeServer | null = null;

afterEach(async () => {
  await server?.stop();
  server = null;
});

async function start(
  api: ReturnType<typeof fakeApi> | null = fakeApi(),
  now?: () => number,
) {
  const logger = { debug: vi.fn(), log: vi.fn(), error: vi.fn() };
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
    store: api
      ? new StoreBridge({
          taskRunId: TASK_RUN_ID,
          claimToken: CLAIM_TOKEN,
          api,
          logger,
          now,
        })
      : undefined,
    token: TOKEN,
    bindAddress: "127.0.0.1",
  });
  const baseUrl = `http://127.0.0.1:${String(await server.start())}`;
  return { baseUrl, logger };
}

function post(
  baseUrl: string,
  pathname: string,
  body: string | Record<string, unknown>,
  authorization: string | null = `Bearer ${TOKEN}`,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (authorization !== null) headers["Authorization"] = authorization;
  return fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function logLines(logger: { log: ReturnType<typeof vi.fn> }): string[] {
  return logger.log.mock.calls.map((call) => String(call[1]));
}

async function rejectionOf(promise: Promise<object>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the call to be refused");
}

const storeClient = (baseUrl: string) =>
  createCodeStepStoreClient(
    [{ resource: "store", action: "write", namespace: "cache" }],
    {
      env: {
        [STEP_BRIDGE_URL_ENV]: baseUrl,
        [STEP_BRIDGE_TOKEN_ENV]: TOKEN,
      },
    },
  );

describe("step bridge store routes", () => {
  test("get forwards the key with the claim token and answers the API's body", async () => {
    const api = fakeApi();
    let tick = 1_000;
    const { baseUrl, logger } = await start(api, () => {
      tick += 1_500;
      return tick;
    });

    const response = await post(baseUrl, STEP_BRIDGE_STORE_GET_PATH, {
      namespace: "cache",
      key: "cursor",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ entry: ENTRY });
    expect(api.getTaskRunStoreEntry).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      namespace: "cache",
      key: "cursor",
    });
    expect(logLines(logger)).toEqual(["store: get cache (found) in 1.5s"]);
  });

  test("list forwards the page request with the claim token", async () => {
    const api = fakeApi();
    const { baseUrl } = await start(api);

    const response = await post(baseUrl, STEP_BRIDGE_STORE_LIST_PATH, {
      namespace: "cache",
      prefix: "c",
      after: "a",
      limit: 10,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [ENTRY], nextAfter: null });
    expect(api.listTaskRunStoreEntries).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      namespace: "cache",
      prefix: "c",
      after: "a",
      limit: 10,
    });
  });

  test("apply forwards the writes with the claim token and logs counts, never keys", async () => {
    const api = fakeApi();
    const { baseUrl, logger } = await start(api);

    const response = await post(baseUrl, STEP_BRIDGE_STORE_APPLY_PATH, {
      namespace: "cache",
      set: { cursor: { value: { page: 3 }, ifVersion: 1 } },
      delete: { old: {} },
    });

    expect(response.status).toBe(200);
    expect(api.applyTaskRunStoreWrites).toHaveBeenCalledWith({
      taskRunId: TASK_RUN_ID,
      claimToken: CLAIM_TOKEN,
      namespace: "cache",
      set: { cursor: { value: { page: 3 }, ifVersion: 1 } },
      delete: { old: {} },
    });
    const [line] = logLines(logger);
    expect(line).toMatch(/^store: apply cache \(1 written, 1 deleted\) in /);
    expect(line).not.toContain("cursor");
  });

  test("relays a refused apply's status, code and failures", async () => {
    const api = fakeApi({
      apply: answer(409, {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "1 write was refused",
        code: "STORE_VERSION_CONFLICT",
        failures: [{ key: "cursor", code: "STORE_VERSION_CONFLICT" }],
      }),
    });
    const { baseUrl, logger } = await start(api);

    const response = await post(baseUrl, STEP_BRIDGE_STORE_APPLY_PATH, {
      namespace: "cache",
      set: { cursor: { value: 1, ifVersion: 1 } },
    });

    expect(response.status).toBe(409);
    expect(stepBridgeErrorResponseSchema.parse(await response.json())).toEqual({
      error: "1 write was refused",
      code: "STORE_VERSION_CONFLICT",
      failures: [{ key: "cursor", code: "STORE_VERSION_CONFLICT" }],
    });
    expect(logLines(logger)[0]).toMatch(
      /^store: apply cache failed in \d+\.\ds \(HTTP 409 STORE_VERSION_CONFLICT\)$/,
    );
  });

  test("relays a usage refusal's meta", async () => {
    const api = fakeApi({
      apply: answer(402, {
        status: 402,
        detail: "Storage limit reached",
        code: "USAGE_LIMIT_EXCEEDED_STORAGE",
        meta: { kind: "storage", period: "2026-11", current: 90, limit: 100 },
      }),
    });
    const { baseUrl } = await start(api);

    const response = await post(baseUrl, STEP_BRIDGE_STORE_APPLY_PATH, {
      namespace: "cache",
      set: { big: { value: "x" } },
    });

    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      error: "Storage limit reached",
      code: "USAGE_LIMIT_EXCEEDED_STORAGE",
      meta: { kind: "storage", period: "2026-11", current: 90, limit: 100 },
    });
  });

  test("the SDK's context.store reads relayed answers and refusals", async () => {
    const api = fakeApi({
      apply: answer(422, {
        status: 422,
        detail: "2 writes were refused",
        code: "STORE_WRITES_REFUSED",
        failures: [
          { key: "a", code: "STORE_VALUE_TOO_LARGE" },
          { key: "b", code: "STORE_VERSION_CONFLICT" },
        ],
      }),
      list: answer(429, {
        status: 429,
        detail: "This run has made its 1000 store calls",
        code: "STORE_RUN_CALL_LIMIT",
        meta: { limit: 1000 },
      }),
    });
    const { baseUrl } = await start(api);
    const store = storeClient(baseUrl);

    expect(await store.get("cursor")).toEqual({
      value: { page: 3 },
      version: 2,
      expiresAt: null,
      updatedAt: ENTRY.updatedAt,
    });

    const refused = await rejectionOf(
      store.apply({ set: { a: { value: 1 }, b: { value: 2, ifVersion: 3 } } }),
    );
    expect(refused).toBeInstanceOf(StoreError);
    expect(refused).toMatchObject({
      code: "STORE_WRITES_REFUSED",
      failures: [
        { key: "a", code: "STORE_VALUE_TOO_LARGE" },
        { key: "b", code: "STORE_VERSION_CONFLICT" },
      ],
    });

    expect(await rejectionOf(store.list())).toMatchObject({
      code: "STORE_RUN_CALL_LIMIT",
      limit: 1000,
    });
  });

  test("answers 502 when the API can't be reached", async () => {
    const api = fakeApi({
      get: () => Promise.reject(new Error("ECONNREFUSED")),
    });
    const { baseUrl } = await start(api);

    const response = await post(baseUrl, STEP_BRIDGE_STORE_GET_PATH, {
      namespace: "cache",
      key: "k",
    });

    expect(response.status).toBe(502);
    expect(
      stepBridgeErrorResponseSchema.safeParse(await response.json()).success,
    ).toBe(true);
  });

  test("answers 502 when the session has no store bridge", async () => {
    const { baseUrl } = await start(null);
    const response = await post(baseUrl, STEP_BRIDGE_STORE_GET_PATH, {
      namespace: "cache",
      key: "k",
    });
    expect(response.status).toBe(502);
  });

  test("rejects a call with no token with 401 before forwarding", async () => {
    const api = fakeApi();
    const { baseUrl } = await start(api);
    const response = await post(
      baseUrl,
      STEP_BRIDGE_STORE_APPLY_PATH,
      { namespace: "cache", set: { k: { value: 1 } } },
      null,
    );
    expect(response.status).toBe(401);
    expect(api.applyTaskRunStoreWrites).not.toHaveBeenCalled();
  });

  test("answers 400 for an invalid body without forwarding", async () => {
    const api = fakeApi();
    const { baseUrl } = await start(api);
    const missingKey = await post(baseUrl, STEP_BRIDGE_STORE_GET_PATH, {
      namespace: "cache",
    });
    const notJson = await post(baseUrl, STEP_BRIDGE_STORE_APPLY_PATH, "{nope");
    expect(missingKey.status).toBe(400);
    expect(notJson.status).toBe(400);
    expect(api.getTaskRunStoreEntry).not.toHaveBeenCalled();
    expect(api.applyTaskRunStoreWrites).not.toHaveBeenCalled();
  });
});
