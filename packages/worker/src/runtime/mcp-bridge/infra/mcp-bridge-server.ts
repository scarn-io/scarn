import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo, Socket } from "node:net";
import {
  MCP_BRIDGE_CALL_METHOD,
  MCP_BRIDGE_CALL_PATH,
  mcpBridgeCallRequestSchema,
  type McpBridgeCallResponse,
  type McpBridgeErrorResponse,
} from "@scarn/sdk/contracts/mcp-bridge";
import {
  STEP_BRIDGE_STORE_APPLY_PATH,
  STEP_BRIDGE_STORE_GET_PATH,
  STEP_BRIDGE_STORE_LIST_PATH,
  STEP_BRIDGE_STORE_METHOD,
  STEP_BRIDGE_WORK_ITEMS_CREATE_PATH,
  STEP_BRIDGE_WORK_ITEMS_METHOD,
  STEP_BRIDGE_WORK_ITEMS_SOURCE_CURSOR_PATH,
  STEP_BRIDGE_WORK_ITEMS_UPSERT_PATH,
  stepBridgeCreateRequestSchema,
  stepBridgeSourceCursorRequestSchema,
  stepBridgeStoreApplyRequestSchema,
  stepBridgeStoreGetRequestSchema,
  stepBridgeStoreListRequestSchema,
  stepBridgeUpsertRequestSchema,
} from "@scarn/sdk/contracts/step-bridge";
import type { z } from "zod";
import type { McpBridge } from "../application/mcp-bridge";
import type { StepBridgeRelayResult } from "../application/step-bridge-relay";
import type { StoreBridge } from "../application/store-bridge";
import type { WorkItemsBridge } from "../application/work-items-bridge";

/**
 * The HTTP face of one step bridge session (ADR 0016, ADR 0018). It serves
 * `POST /mcp/call` with a JSON `{ server, tool, args, timeoutMs? }` body, and
 * the `POST /work-items/*` and `POST /store/*` routes of
 * `@scarn/sdk/contracts/step-bridge`.
 *
 *   - 401 for a missing or wrong `Authorization: Bearer` token (compared in
 *     constant time, never logged), checked before anything else;
 *   - 404 for any other method or path, and for a server the step didn't
 *     declare;
 *   - 413 for a body over {@link MAX_MCP_BRIDGE_REQUEST_BYTES} (an MCP call)
 *     or {@link MAX_WORK_ITEMS_BRIDGE_REQUEST_BYTES} (a work-item or store
 *     call);
 *   - 400 for a body that isn't JSON or doesn't match the request schema;
 *   - 503 when the call was aborted (the run is ending or the bridge stopped);
 *   - 200 with the call's outcome.
 *
 * A work-item or store call otherwise answers what {@link WorkItemsBridge} or
 * {@link StoreBridge} relays from the API, or 502 when the session has none.
 * Every non-200
 * carries `{ error }`. A client that disconnects mid-MCP-call aborts its call.
 */

export const MAX_MCP_BRIDGE_REQUEST_BYTES = 1024 * 1024;
/** The API's own cap on a `work-item-upserts` body. */
export const MAX_WORK_ITEMS_BRIDGE_REQUEST_BYTES = 5 * 1024 * 1024;

type StepBridgeBody = StepBridgeRelayResult["body"];
/** The relays a session may hold, one per family of bridge routes. */
type StepBridgeTargets = {
  workItems: WorkItemsBridge | undefined;
  store: StoreBridge | undefined;
};
/** Parses a route's raw body and forwards it, or answers 400 or 502. */
type StepBridgeRoute = (
  targets: StepBridgeTargets,
  body: string,
) => Promise<StepBridgeRelayResult>;

function bridgeRoute<TTarget, TRequest>(
  pick: (targets: StepBridgeTargets) => TTarget | undefined,
  missing: string,
  schema: z.ZodType<TRequest>,
  invalid: string,
  forward: (
    target: TTarget,
    request: TRequest,
  ) => Promise<StepBridgeRelayResult>,
): StepBridgeRoute {
  return async (targets, body) => {
    const target = pick(targets);
    if (target === undefined) {
      return { status: 502, body: { error: missing } };
    }
    const parsed = schema.safeParse(parseJson(body));
    if (!parsed.success) {
      return { status: 400, body: { error: invalid } };
    }
    return await forward(target, parsed.data);
  };
}

const NO_WORK_ITEMS = "This worker has no Scarn API to send work items to";
const NO_STORE = "This worker has no Scarn API to send store calls to";
const workItemsOf = (targets: StepBridgeTargets) => targets.workItems;
const storeOf = (targets: StepBridgeTargets) => targets.store;

const stepBridgeRoutes = new Map<string, StepBridgeRoute>([
  [
    STEP_BRIDGE_WORK_ITEMS_UPSERT_PATH,
    bridgeRoute(
      workItemsOf,
      NO_WORK_ITEMS,
      stepBridgeUpsertRequestSchema,
      "Request body is not a valid work-item upsert",
      (workItems, request) => workItems.upsert(request),
    ),
  ],
  [
    STEP_BRIDGE_WORK_ITEMS_CREATE_PATH,
    bridgeRoute(
      workItemsOf,
      NO_WORK_ITEMS,
      stepBridgeCreateRequestSchema,
      "Request body is not a valid work-item create",
      (workItems, request) => workItems.create(request),
    ),
  ],
  [
    STEP_BRIDGE_WORK_ITEMS_SOURCE_CURSOR_PATH,
    bridgeRoute(
      workItemsOf,
      NO_WORK_ITEMS,
      stepBridgeSourceCursorRequestSchema,
      "Request body is not a valid work-item source cursor request",
      (workItems, request) => workItems.sourceCursor(request),
    ),
  ],
  [
    STEP_BRIDGE_STORE_GET_PATH,
    bridgeRoute(
      storeOf,
      NO_STORE,
      stepBridgeStoreGetRequestSchema,
      "Request body is not a valid store get",
      (store, request) => store.get(request),
    ),
  ],
  [
    STEP_BRIDGE_STORE_LIST_PATH,
    bridgeRoute(
      storeOf,
      NO_STORE,
      stepBridgeStoreListRequestSchema,
      "Request body is not a valid store list",
      (store, request) => store.list(request),
    ),
  ],
  [
    STEP_BRIDGE_STORE_APPLY_PATH,
    bridgeRoute(
      storeOf,
      NO_STORE,
      stepBridgeStoreApplyRequestSchema,
      "Request body is not a valid store apply",
      (store, request) => store.apply(request),
    ),
  ],
]);

export type McpBridgeServerOptions = {
  bridge: McpBridge;
  /** Answers the `/work-items/*` routes; without it they answer 502. */
  workItems?: WorkItemsBridge | undefined;
  /** Answers the `/store/*` routes; without it they answer 502. */
  store?: StoreBridge | undefined;
  token: string;
  bindAddress: string;
};

export class McpBridgeServer {
  private readonly bridge: McpBridge;
  private readonly targets: StepBridgeTargets;
  private readonly expectedAuthorization: Buffer;
  private readonly bindAddress: string;
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((req, res) => {
    void this.handle(req, res);
  });

  constructor(options: McpBridgeServerOptions) {
    this.bridge = options.bridge;
    this.targets = { workItems: options.workItems, store: options.store };
    this.expectedAuthorization = Buffer.from(`Bearer ${options.token}`);
    this.bindAddress = options.bindAddress;
    this.server.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.once("close", () => this.sockets.delete(socket));
    });
  }

  async start(): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, this.bindAddress, () => {
        this.server.off("error", reject);
        resolve((this.server.address() as AddressInfo).port);
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.server.listening) {
      return;
    }
    const closed = new Promise<void>((resolve, reject) => {
      this.server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
    for (const socket of this.sockets) {
      socket.destroy();
    }
    await closed;
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    try {
      if (!this.isAuthorized(req.headers.authorization)) {
        respondError(res, 401, "Missing or invalid bearer token");
        return;
      }
      if (
        req.method === MCP_BRIDGE_CALL_METHOD &&
        req.url === MCP_BRIDGE_CALL_PATH
      ) {
        await this.handleMcpCall(req, res);
        return;
      }
      const route =
        req.method === STEP_BRIDGE_WORK_ITEMS_METHOD ||
        req.method === STEP_BRIDGE_STORE_METHOD
          ? stepBridgeRoutes.get(req.url ?? "")
          : undefined;
      if (route) {
        await this.handleStepBridgeRoute(req, res, route);
        return;
      }
      respondError(res, 404, "Not found");
    } catch {
      respondError(res, 500, "Internal MCP bridge error");
    }
  }

  private async handleMcpCall(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const body = await readBody(req, MAX_MCP_BRIDGE_REQUEST_BYTES);
    if (body === null) {
      respondError(
        res,
        413,
        `Request body is over ${String(MAX_MCP_BRIDGE_REQUEST_BYTES)} bytes`,
      );
      return;
    }
    const parsed = mcpBridgeCallRequestSchema.safeParse(parseJson(body));
    if (!parsed.success) {
      respondError(res, 400, "Request body is not a valid MCP bridge call");
      return;
    }
    const disconnected = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) disconnected.abort();
    });
    const result = await this.bridge.call(parsed.data, disconnected.signal);
    switch (result.status) {
      case "not_declared":
        respondError(
          res,
          404,
          `MCP server "${parsed.data.server}" is not declared by this step`,
        );
        return;
      case "aborted":
        respondError(res, 503, "The MCP call was aborted");
        return;
      case "outcome":
        respondJson(res, 200, result.response);
        return;
    }
  }

  private async handleStepBridgeRoute(
    req: IncomingMessage,
    res: ServerResponse,
    route: StepBridgeRoute,
  ): Promise<void> {
    const body = await readBody(req, MAX_WORK_ITEMS_BRIDGE_REQUEST_BYTES);
    if (body === null) {
      respondError(
        res,
        413,
        `Request body is over ${String(MAX_WORK_ITEMS_BRIDGE_REQUEST_BYTES)} bytes`,
      );
      return;
    }
    const result = await route(this.targets, body);
    respondJson(res, result.status, result.body);
  }

  private isAuthorized(header: string | undefined): boolean {
    if (header === undefined) {
      return false;
    }
    const actual = Buffer.from(header);
    return (
      actual.length === this.expectedAuthorization.length &&
      timingSafeEqual(actual, this.expectedAuthorization)
    );
  }
}

const INVALID_JSON = Symbol("invalid-json");

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

/**
 * Reads the body, or returns `null` once it exceeds the limit. An oversized
 * body is still drained (not stored) so the 413 reaches the client.
 */
async function readBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string | null> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > maxBytes) {
    req.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size <= maxBytes) {
      chunks.push(buffer);
    }
  }
  if (size > maxBytes) {
    return null;
  }
  return Buffer.concat(chunks).toString("utf8");
}

function respondError(res: ServerResponse, status: number, error: string) {
  const body: McpBridgeErrorResponse = { error };
  respondJson(res, status, body);
}

function respondJson(
  res: ServerResponse,
  status: number,
  body: McpBridgeCallResponse | McpBridgeErrorResponse | StepBridgeBody,
): void {
  if (res.headersSent || res.destroyed) {
    return;
  }
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}
