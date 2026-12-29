/**
 * `context.store` for code steps: reads and writes of the run's project's
 * store, typed from the step's `Features.store.*` grants.
 *
 * - `get(key)` and `list(options)`, with `read` or `write` on the namespace;
 * - `set(key, value, options)`, `delete(key, options)` and `apply(writes)`,
 *   with `write` on it. Each commits before it returns; `set` and `delete`
 *   are an `apply` with one write.
 *
 * With one namespace granted the methods target it directly; `ns(name)`
 * picks one of several (and also works with one).
 *
 * The real client posts to the worker's per-run step bridge
 * (`contracts/step-bridge.ts`), as `context.workItems` does. Every refusal
 * throws a `StoreError` carrying the API's code.
 */
import { prettifyError, type ZodType } from "zod";
import {
  STEP_BRIDGE_STORE_APPLY_PATH,
  STEP_BRIDGE_STORE_GET_PATH,
  STEP_BRIDGE_STORE_LIST_PATH,
  STEP_BRIDGE_STORE_METHOD,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
  stepBridgeErrorResponseSchema,
  stepBridgeStoreApplyRequestSchema,
  stepBridgeStoreApplyResponseSchema,
  stepBridgeStoreGetRequestSchema,
  stepBridgeStoreGetResponseSchema,
  stepBridgeStoreListRequestSchema,
  stepBridgeStoreListResponseSchema,
  type StepBridgeErrorResponse,
  type StepBridgeStoreApplyRequest,
  type StepBridgeStoreApplyResponse,
  type StepBridgeStoreEntry,
  type StepBridgeStoreGetRequest,
  type StepBridgeStoreGetResponse,
  type StepBridgeStoreListRequest,
  type StepBridgeStoreListResponse,
  type StoreDeleteWrite,
  type StoreSetWrite,
} from "../contracts/step-bridge";
import type { Grant, StoreGrant } from "./step-features";
import {
  STORE_INVALID_ARGUMENTS,
  STORE_UNAVAILABLE,
  StoreError,
} from "./store-errors";
import { STORE_ERROR_CODES } from "./store-limits";

/** A JSON value the store holds. */
export type StoreValue = StoreSetWrite["value"];

/** A live entry: its value, its version (for `ifVersion`), expiry and last write time. */
export type StoreEntry = {
  readonly value: StoreValue;
  readonly version: number;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
};

/** An entry of a `list` page or an `apply` result, with its key. */
export type StoreListedEntry = StoreEntry & { readonly key: string };

export type StoreListOptions = {
  /** Only keys starting with this. */
  readonly prefix?: string;
  /** Start after this key: the previous page's `nextAfter`. */
  readonly after?: string;
  /** At most this many entries, 1–100 (100 when omitted). */
  readonly limit?: number;
};

export type StoreListPage = {
  readonly items: StoreListedEntry[];
  /** Pass as `after` for the next page; null on the last page. */
  readonly nextAfter: string | null;
};

export type StoreSetOptions = {
  /** `0`: only if the key doesn't exist; any other number: only if the entry is still at it. */
  readonly ifVersion?: number;
  /** Expire the entry after this many seconds, 60 to 90 days. */
  readonly ttlSeconds?: number;
};

export type StoreDeleteOptions = {
  /** `0`: only if the key doesn't exist; any other number: only if the entry is still at it. */
  readonly ifVersion?: number;
};

/** The writes of one `apply`, keyed by store key. A key may not be in both. */
export type StoreApplyWrites = {
  readonly set?: Readonly<Record<string, StoreSetWrite>>;
  readonly delete?: Readonly<Record<string, StoreDeleteWrite>>;
};

export type StoreApplyResult = {
  /** The entries the sets left, in key order. */
  readonly written: StoreListedEntry[];
  /** The keys deleted, whether or not they existed. */
  readonly deleted: string[];
};

/** `get` and `list` on one namespace. */
export type StoreReader = {
  /** The live entry, or null when the key is missing or expired. */
  readonly get: (key: string) => Promise<StoreEntry | null>;
  readonly list: (options?: StoreListOptions) => Promise<StoreListPage>;
};

/** `get`, `list` and the writes on one namespace. Each write commits before it returns. */
export type StoreWriter = StoreReader & {
  /** Sets one key and returns its entry with the new version. */
  readonly set: (
    key: string,
    value: StoreValue,
    options?: StoreSetOptions,
  ) => Promise<StoreEntry>;
  readonly delete: (key: string, options?: StoreDeleteOptions) => Promise<void>;
  /** Writes every set and delete in one transaction, or none of them. */
  readonly apply: (writes: StoreApplyWrites) => Promise<StoreApplyResult>;
};

type StoreGrantsIn<TGrants extends Grant> = Extract<
  TGrants,
  { resource: "store" }
>;

/** The namespaces `TGrants` cover. */
export type StoreNamespaces<TGrants extends Grant> =
  StoreGrantsIn<TGrants>["namespace"];

type WritableNamespaces<TGrants extends Grant> = Extract<
  StoreGrantsIn<TGrants>,
  { action: "write" }
>["namespace"];

/** The client of one namespace: a writer when a `write` grant covers it. */
export type StoreNamespaceClient<
  TGrants extends Grant,
  TNamespace extends string,
> = [TNamespace] extends [WritableNamespaces<TGrants>]
  ? StoreWriter
  : StoreReader;

type IsUnion<T, U = T> = T extends unknown
  ? [U] extends [T]
    ? false
    : true
  : never;

/**
 * `context.store` for a step whose grants are `TGrants`: `ns(name)` takes
 * any granted namespace; with exactly one, its methods are also on the
 * client itself.
 */
export type StoreClient<TGrants extends Grant> = {
  readonly ns: <const TNamespace extends StoreNamespaces<TGrants>>(
    namespace: TNamespace,
  ) => StoreNamespaceClient<TGrants, TNamespace>;
} & (true extends IsUnion<StoreNamespaces<TGrants>>
  ? unknown
  : StoreNamespaceClient<TGrants, StoreNamespaces<TGrants>>);

/** True when `TGrants` give the step a `context.store`. */
export type HasStoreClient<TGrants extends Grant> = [
  StoreGrantsIn<TGrants>,
] extends [never]
  ? false
  : true;

/** What a client sends once the arguments are validated; the real and fake clients share it. */
export type StoreBackend = {
  readonly get: (
    request: StepBridgeStoreGetRequest,
  ) => StepBridgeStoreGetResponse | Promise<StepBridgeStoreGetResponse>;
  readonly list: (
    request: StepBridgeStoreListRequest,
  ) => StepBridgeStoreListResponse | Promise<StepBridgeStoreListResponse>;
  readonly apply: (
    request: StepBridgeStoreApplyRequest,
  ) => StepBridgeStoreApplyResponse | Promise<StepBridgeStoreApplyResponse>;
};

/** The store grants among `grants`, one per namespace: `write` wins over `read`. */
export function storeGrantsOf(grants: readonly Grant[]): StoreGrant[] {
  const byNamespace = new Map<string, StoreGrant["action"]>();
  for (const grant of grants) {
    if (grant.resource !== "store") continue;
    if (byNamespace.get(grant.namespace) === "write") continue;
    byNamespace.set(grant.namespace, grant.action);
  }
  return [...byNamespace].map(([namespace, action]) => ({
    resource: "store",
    action,
    namespace,
  }));
}

/** True when `grants` give a code step a `context.store`. */
export function grantsHaveStoreClient(grants: readonly Grant[]): boolean {
  return grants.some((grant) => grant.resource === "store");
}

function parseArgs<T>(
  method: string,
  schema: ZodType<T>,
  // eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied args
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new StoreError(
      `store.${method}: invalid arguments:\n${prettifyError(parsed.error)}`,
      STORE_INVALID_ARGUMENTS,
    );
  }
  return parsed.data;
}

const toEntry = ({
  value,
  version,
  expiresAt,
  updatedAt,
}: StepBridgeStoreEntry): StoreEntry => ({
  value,
  version,
  expiresAt,
  updatedAt,
});

const toListedEntry = (entry: StepBridgeStoreEntry): StoreListedEntry => ({
  key: entry.key,
  ...toEntry(entry),
});

function namespaceClient(
  namespace: string,
  writable: boolean,
  backend: StoreBackend,
): StoreReader | StoreWriter {
  const get: StoreReader["get"] = async (key) => {
    const request = parseArgs("get", stepBridgeStoreGetRequestSchema, {
      namespace,
      key,
    });
    const { entry } = await backend.get(request);
    return entry === null ? null : toEntry(entry);
  };
  const list: StoreReader["list"] = async (options = {}) => {
    const request = parseArgs("list", stepBridgeStoreListRequestSchema, {
      namespace,
      ...options,
    });
    const page = await backend.list(request);
    return { items: page.items.map(toListedEntry), nextAfter: page.nextAfter };
  };
  if (!writable) return Object.freeze({ get, list });

  const send = async (method: string, writes: StoreApplyWrites) => {
    const request = parseArgs(method, stepBridgeStoreApplyRequestSchema, {
      namespace,
      ...writes,
    });
    return await backend.apply(request);
  };
  const apply: StoreWriter["apply"] = async (writes) => {
    const result = await send("apply", writes);
    return {
      written: result.written.map(toListedEntry),
      deleted: result.deleted,
    };
  };
  const set: StoreWriter["set"] = async (key, value, options = {}) => {
    const result = await send("set", { set: { [key]: { value, ...options } } });
    const entry = result.written.find((written) => written.key === key);
    if (entry === undefined) {
      throw new StoreError(
        `store.set: the step bridge didn't return the entry for ${JSON.stringify(key)}.`,
        STORE_UNAVAILABLE,
      );
    }
    return toEntry(entry);
  };
  const remove: StoreWriter["delete"] = async (key, options = {}) => {
    await send("delete", { delete: { [key]: options } });
  };
  return Object.freeze({ get, list, set, delete: remove, apply });
}

/** Builds `context.store` over any backend, for the namespaces `grants` cover. */
export function buildStoreClient<TGrants extends Grant>(
  grants: readonly TGrants[],
  backend: StoreBackend,
): StoreClient<TGrants> {
  const clients = new Map(
    storeGrantsOf(grants).map((grant) => [
      grant.namespace,
      namespaceClient(grant.namespace, grant.action === "write", backend),
    ]),
  );
  const ns = (namespace: string) => {
    const client = clients.get(namespace);
    if (client === undefined) {
      throw new StoreError(
        `store.ns(${JSON.stringify(namespace)}): this step has no Features.store grant on that namespace. It may use ${[...clients.keys()].map((name) => JSON.stringify(name)).join(", ")}.`,
        STORE_ERROR_CODES.grantMissing,
      );
    }
    return client;
  };
  const only = clients.size === 1 ? [...clients.values()][0] : undefined;
  return Object.freeze({ ...only, ns }) as unknown as StoreClient<TGrants>;
}

export type StoreBridgeFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export type CodeStepStoreClientOptions = {
  /** Where the bridge env vars are read from; defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: StoreBridgeFetch;
};

type BridgeEndpoint = { readonly baseUrl: string; readonly token: string };

const metaNumber = (
  meta: StepBridgeErrorResponse["meta"],
  name: "current" | "limit",
): number | undefined => {
  const value = meta?.[name];
  return typeof value === "number" ? value : undefined;
};

/** The `StoreError` for a non-200 bridge response, keeping the API's code, failures and limits. */
async function bridgeError(
  method: string,
  response: Response,
): Promise<StoreError> {
  const text = await response.text().catch(() => "");
  let body: StepBridgeErrorResponse = { error: text };
  try {
    const parsed = stepBridgeErrorResponseSchema.safeParse(JSON.parse(text));
    if (parsed.success) body = parsed.data;
  } catch {
    // Not JSON: keep the raw text as the detail.
  }
  const status = response.status;
  const code =
    body.code ??
    (status === 400 || status === 413 || status === 422
      ? STORE_INVALID_ARGUMENTS
      : STORE_UNAVAILABLE);
  const reason =
    body.code === undefined && status === 401
      ? "the step bridge rejected this run's token"
      : body.code === undefined && status === 413
        ? "the request is too large for the step bridge"
        : body.error || `the step bridge answered HTTP ${String(status)}`;
  const current = metaNumber(body.meta, "current");
  const limit = metaNumber(body.meta, "limit");
  return new StoreError(`store.${method} was refused: ${reason}`, code, {
    ...(body.failures !== undefined ? { failures: body.failures } : {}),
    ...(current !== undefined ? { current } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
}

function bridgeBackend(options: CodeStepStoreClientOptions): StoreBackend {
  let endpoint: BridgeEndpoint | undefined;
  const resolveEndpoint = (method: string): BridgeEndpoint => {
    if (endpoint !== undefined) return endpoint;
    const env =
      options.env ??
      (
        globalThis as {
          process?: { env?: Readonly<Record<string, string | undefined>> };
        }
      ).process?.env ??
      {};
    const url = env[STEP_BRIDGE_URL_ENV]?.trim();
    const token = env[STEP_BRIDGE_TOKEN_ENV]?.trim();
    if (!url || !token) {
      throw new StoreError(
        `store.${method} can't be called: ${STEP_BRIDGE_URL_ENV} and ${STEP_BRIDGE_TOKEN_ENV} aren't set, so this code isn't running inside a Scarn run. In a unit test, pass createFakeStore(...) from @scarn/sdk/testing as context.store.`,
        STORE_UNAVAILABLE,
      );
    }
    endpoint = { baseUrl: url.replace(/\/+$/, ""), token };
    return endpoint;
  };
  const doFetch: StoreBridgeFetch =
    options.fetch ?? ((url, init) => fetch(url, init));

  const post = async <T>(
    method: string,
    path: string,
    body: object,
    schema: ZodType<T>,
  ): Promise<T> => {
    const { baseUrl, token } = resolveEndpoint(method);
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path}`, {
        method: STEP_BRIDGE_STORE_METHOD,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new StoreError(
        `store.${method}: couldn't reach the step bridge: ${error instanceof Error ? error.message : String(error)}`,
        STORE_UNAVAILABLE,
      );
    }
    if (response.status !== 200) throw await bridgeError(method, response);
    const json: unknown = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new StoreError(
        `store.${method}: the step bridge sent a response this SDK doesn't understand:\n${prettifyError(parsed.error)}`,
        STORE_UNAVAILABLE,
      );
    }
    return parsed.data;
  };

  return {
    get: (request) =>
      post(
        "get",
        STEP_BRIDGE_STORE_GET_PATH,
        request,
        stepBridgeStoreGetResponseSchema,
      ),
    list: (request) =>
      post(
        "list",
        STEP_BRIDGE_STORE_LIST_PATH,
        request,
        stepBridgeStoreListResponseSchema,
      ),
    apply: (request) =>
      post(
        "apply",
        STEP_BRIDGE_STORE_APPLY_PATH,
        request,
        stepBridgeStoreApplyResponseSchema,
      ),
  };
}

/**
 * The real `context.store` of a code step with `grants`: calls go through the
 * worker's step bridge. Outside a run (no bridge env) every call throws a
 * `StoreError` with code `STORE_UNAVAILABLE`; use `createFakeStore` in unit
 * tests.
 */
export function createCodeStepStoreClient<TGrants extends Grant>(
  grants: readonly TGrants[],
  options: CodeStepStoreClientOptions = {},
): StoreClient<TGrants> {
  return buildStoreClient(grants, bridgeBackend(options));
}
