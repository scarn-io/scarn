/**
 * Work-item, store and files routes of the per-run step bridge, shared by
 * the SDK and the worker (store and files routes: see "Store" and "Files"
 * below). A code step's
 * `context.workItems` posts to the same bridge as
 * `context.connectors` (`mcp-bridge.ts`: same base URL and bearer token env vars);
 * the worker forwards each call to the API's code-step work-item routes with
 * the run's claim token, which never enters the container.
 *
 * | Bridge route                      | API route                                         |
 * | --------------------------------- | ------------------------------------------------- |
 * | `POST /work-items/upsert`         | `POST /task-runs/:taskRunId/work-item-upserts`    |
 * | `POST /work-items/create`         | `POST /task-runs/:taskRunId/work-item-creates`    |
 * | `POST /work-items/source-cursor`  | `POST /task-runs/:taskRunId/work-item-source-cursor` |
 *
 * A request body is the API body without `claimToken`; `create` also leaves
 * out `workItemId` and `scope`, which the worker fills in (a fresh UUIDv7 and
 * `"project"`). A 200 body is the API's response unchanged.
 *
 * Other status codes carry `stepBridgeErrorResponseSchema`: 400 for a
 * malformed request, 401 for a missing or wrong bearer token, 413 for a body
 * that is too large, and the API's own 4xx status and `code` relayed as they
 * are (422 `WORK_ITEM_GRANT_MISSING` with `refused`, 403 `PROJECT_FORBIDDEN`,
 * 422 for a validation failure). 502 means the worker couldn't reach the API.
 */
import { z } from "zod";
import { artifactKindSchema } from "./artifacts";
import { MCP_BRIDGE_TOKEN_ENV, MCP_BRIDGE_URL_ENV } from "./mcp-bridge";

/** The bridge's base URL, as seen from inside the step's container. */
export const STEP_BRIDGE_URL_ENV = MCP_BRIDGE_URL_ENV;
/** The bearer token every bridge request must send. */
export const STEP_BRIDGE_TOKEN_ENV = MCP_BRIDGE_TOKEN_ENV;

export const STEP_BRIDGE_WORK_ITEMS_METHOD = "POST";
export const STEP_BRIDGE_WORK_ITEMS_UPSERT_PATH = "/work-items/upsert";
export const STEP_BRIDGE_WORK_ITEMS_CREATE_PATH = "/work-items/create";
export const STEP_BRIDGE_WORK_ITEMS_SOURCE_CURSOR_PATH =
  "/work-items/source-cursor";

/** At most this many items in one `upsert` call. */
export const MAX_WORK_ITEM_UPSERTS = 100;

/** The platforms a code step may write: the ones a user's sync path writes. */
export const workItemUpsertPlatformValues = [
  "custom",
  "jira",
  "github",
] as const;
export const workItemUpsertPlatformSchema = z.enum(
  workItemUpsertPlatformValues,
);
export type WorkItemUpsertPlatform = z.infer<
  typeof workItemUpsertPlatformSchema
>;

const labelsSchema = z.array(z.string().trim().min(1).max(200)).max(50);
const fieldsSchema = z.record(z.string(), z.unknown());
const platformKeySchema = z.string().trim().min(1).max(500);

/**
 * One imported item, keyed by `(platform, platformKey)`. `sourceUpdatedAt`
 * is required: an item only overwrites a stored one when it is strictly
 * newer. `state` is the source's: `closed` closes the stored item, `open`
 * reopens it. Leaving `labels` out keeps an existing item's labels.
 */
export const workItemUpsertItemSchema = z.object({
  platform: workItemUpsertPlatformSchema,
  platformKey: platformKeySchema,
  platformId: z.string().trim().min(1).nullable().optional(),
  url: z.url().nullable().optional(),
  title: z.string().trim().min(1),
  description: z.string().min(1),
  state: z.enum(["open", "closed"]).optional(),
  sourceCreatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  sourceUpdatedAt: z.iso.datetime({ offset: true }),
  fields: fieldsSchema.optional(),
  labels: labelsSchema.optional(),
});
export type WorkItemUpsertItem = z.input<typeof workItemUpsertItemSchema>;

export const stepBridgeUpsertRequestSchema = z.object({
  items: z
    .array(workItemUpsertItemSchema)
    .min(1)
    .max(MAX_WORK_ITEM_UPSERTS)
    .superRefine((items, context) => {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        const key = `${item.platform}:${item.platformKey}`;
        if (seen.has(key)) {
          context.addIssue({
            code: "custom",
            message: `platformKey ${item.platformKey} on ${item.platform} appears more than once in this call`,
            path: [index, "platformKey"],
          });
        }
        seen.add(key);
      });
    }),
});
export type StepBridgeUpsertRequest = z.infer<
  typeof stepBridgeUpsertRequestSchema
>;

/** One written item: `created` for a new key, `updated` for newer source data. */
export const upsertedWorkItemSchema = z.object({
  workItemId: z.string(),
  platform: z.string(),
  platformKey: z.string(),
  outcome: z.enum(["created", "updated"]),
});
export type UpsertedWorkItem = z.infer<typeof upsertedWorkItemSchema>;

/** Items written, in input order; items that weren't newer count as `unchanged`. */
export const stepBridgeUpsertResponseSchema = z.object({
  items: z.array(upsertedWorkItemSchema),
  counts: z.object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
  }),
});
export type StepBridgeUpsertResponse = z.infer<
  typeof stepBridgeUpsertResponseSchema
>;

/**
 * A top-level item in the run's project, on platform `custom`, keyed by
 * `platformKey`. A key the project already has returns that item unchanged.
 */
export const workItemCreateItemSchema = z.object({
  platformKey: platformKeySchema,
  url: z.url().optional(),
  title: z.string().trim().min(1).max(500),
  description: z.string().trim().min(1).max(50_000),
  fields: fieldsSchema.optional(),
  labels: labelsSchema.optional(),
});
export type WorkItemCreateItem = z.input<typeof workItemCreateItemSchema>;

export const stepBridgeCreateRequestSchema = workItemCreateItemSchema;
export type StepBridgeCreateRequest = z.infer<
  typeof stepBridgeCreateRequestSchema
>;

/** `created` is false when the project already had the `platformKey`. */
export const stepBridgeCreateResponseSchema = z.object({
  workItemId: z.string(),
  created: z.boolean(),
});
export type CreatedWorkItem = z.infer<typeof stepBridgeCreateResponseSchema>;

/** Which items a cursor covers: one platform, keys under `keyPrefix` (all when omitted). */
export const workItemSourceSchema = z.object({
  platform: workItemUpsertPlatformSchema,
  keyPrefix: z.string().max(500).optional(),
});
export type WorkItemSource = z.input<typeof workItemSourceSchema>;

export const stepBridgeSourceCursorRequestSchema = workItemSourceSchema;
export type StepBridgeSourceCursorRequest = z.infer<
  typeof stepBridgeSourceCursorRequestSchema
>;

/** The newest `sourceUpdatedAt` under the prefix; null when there is none. */
export const stepBridgeSourceCursorResponseSchema = z.object({
  sourceUpdatedAt: z.string().nullable(),
});
export type StepBridgeSourceCursorResponse = z.infer<
  typeof stepBridgeSourceCursorResponseSchema
>;

// ─── Store ────────────────────────────────────────────────────────────────────
//
// | Bridge route         | API route                                  |
// | -------------------- | ------------------------------------------ |
// | `POST /store/get`    | `POST /task-runs/:taskRunId/store-get`     |
// | `POST /store/list`   | `POST /task-runs/:taskRunId/store-list`    |
// | `POST /store/apply`  | `POST /task-runs/:taskRunId/store-apply`   |
//
// A request body is the API body without `claimToken`, and a 200 body is the
// API's response unchanged. `context.store.set` and `delete` are `/store/apply`
// with one write. A refusal is relayed with the API's status and `code`; a
// refused `apply` also carries `failures`, and a usage refusal
// (`STORE_PROJECT_FULL`, `USAGE_LIMIT_EXCEEDED_STORAGE`) `meta.current` and
// `meta.limit` (`STORE_RUN_CALL_LIMIT`: `meta.limit`).

export const STEP_BRIDGE_STORE_METHOD = "POST";
export const STEP_BRIDGE_STORE_GET_PATH = "/store/get";
export const STEP_BRIDGE_STORE_LIST_PATH = "/store/list";
export const STEP_BRIDGE_STORE_APPLY_PATH = "/store/apply";

const storeNamespaceSchema = z.string().min(1).max(100);
const storeKeySchema = z.string().min(1);
const storeIfVersionSchema = z.number().int().min(0).optional();

export const stepBridgeStoreGetRequestSchema = z.object({
  namespace: storeNamespaceSchema,
  key: storeKeySchema,
});
export type StepBridgeStoreGetRequest = z.infer<
  typeof stepBridgeStoreGetRequestSchema
>;

export const stepBridgeStoreListRequestSchema = z.object({
  namespace: storeNamespaceSchema,
  prefix: z.string().max(200).optional(),
  after: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type StepBridgeStoreListRequest = z.infer<
  typeof stepBridgeStoreListRequestSchema
>;

/** One set in an `apply`: the new value, with its own `ifVersion` and `ttlSeconds`. */
export const storeSetWriteSchema = z.object({
  value: z.json(),
  /** `0`: only if the key doesn't exist; any other number: only if still at it. */
  ifVersion: storeIfVersionSchema,
  ttlSeconds: z.number().optional(),
});
export type StoreSetWrite = z.input<typeof storeSetWriteSchema>;

export const storeDeleteWriteSchema = z.object({
  ifVersion: storeIfVersionSchema,
});
export type StoreDeleteWrite = z.input<typeof storeDeleteWriteSchema>;

/** Sets and deletes of one namespace, written all or nothing. */
export const stepBridgeStoreApplyRequestSchema = z.object({
  namespace: storeNamespaceSchema,
  set: z.record(z.string(), storeSetWriteSchema).optional(),
  delete: z.record(z.string(), storeDeleteWriteSchema).optional(),
});
export type StepBridgeStoreApplyRequest = z.infer<
  typeof stepBridgeStoreApplyRequestSchema
>;

/**
 * An entry as the bridge returns it. The API's entry carries more fields
 * (`namespace`, `sizeBytes`, who wrote it); they are ignored here.
 */
export const stepBridgeStoreEntrySchema = z.object({
  key: z.string(),
  value: z.json(),
  /** Goes up by one on every write; pass it back as `ifVersion`. */
  version: z.number().int(),
  expiresAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type StepBridgeStoreEntry = z.infer<typeof stepBridgeStoreEntrySchema>;

/** `entry` is null for a missing or expired key. */
export const stepBridgeStoreGetResponseSchema = z.object({
  entry: stepBridgeStoreEntrySchema.nullable(),
});
export type StepBridgeStoreGetResponse = z.infer<
  typeof stepBridgeStoreGetResponseSchema
>;

/** Live entries in key order; `nextAfter` is null on the last page. */
export const stepBridgeStoreListResponseSchema = z.object({
  items: z.array(stepBridgeStoreEntrySchema),
  nextAfter: z.string().nullable(),
});
export type StepBridgeStoreListResponse = z.infer<
  typeof stepBridgeStoreListResponseSchema
>;

/** The entries the sets left, in key order, and the keys deleted. */
export const stepBridgeStoreApplyResponseSchema = z.object({
  written: z.array(stepBridgeStoreEntrySchema),
  deleted: z.array(z.string()),
});
export type StepBridgeStoreApplyResponse = z.infer<
  typeof stepBridgeStoreApplyResponseSchema
>;

// ─── Files ────────────────────────────────────────────────────────────────────
//
// | Bridge route          | API route                                              |
// | --------------------- | ------------------------------------------------------ |
// | `POST /files/list`    | `POST /task-runs/:taskRunId/files-list`                |
// | `POST /files/stat`    | `POST /task-runs/:taskRunId/files-stat`                |
// | `POST /files/read`    | `-download-url`, then a GET of the presigned URL       |
// | `POST /files/write`   | `-uploads`, a PUT of the presigned URL, then `-record` |
// | `POST /files/move`    | `POST /task-runs/:taskRunId/files-moves`               |
// | `POST /files/delete`  | `POST /task-runs/:taskRunId/files-deletes`             |
//
// `list`, `stat`, `move` and `delete` take and return JSON like the store
// routes. `read` takes `{ path }` as JSON and answers with the file's raw
// bytes, with its `content-type` and `content-length`. `write` takes the
// raw bytes as the body, with a real `content-length` (no chunked bodies:
// the presigned PUT needs the size), the path URI-encoded in
// `STEP_BRIDGE_FILES_PATH_HEADER`, an optional `ifRevision` in
// `STEP_BRIDGE_FILES_IF_REVISION_HEADER` and an optional `content-type`
// (absent: the server infers it from the extension); it answers with the
// written file. A refusal is relayed with the API's status,
// `code` and `meta` (`meta.current`/`meta.limit` for usage refusals).

export const STEP_BRIDGE_FILES_METHOD = "POST";
export const STEP_BRIDGE_FILES_LIST_PATH = "/files/list";
export const STEP_BRIDGE_FILES_STAT_PATH = "/files/stat";
export const STEP_BRIDGE_FILES_READ_PATH = "/files/read";
export const STEP_BRIDGE_FILES_WRITE_PATH = "/files/write";
export const STEP_BRIDGE_FILES_MOVE_PATH = "/files/move";
export const STEP_BRIDGE_FILES_DELETE_PATH = "/files/delete";
/** The written file's path, URI-encoded (`encodeURIComponent`). */
export const STEP_BRIDGE_FILES_PATH_HEADER = "x-scarn-file-path";
/** The `ifRevision` of a write, as a decimal integer; absent for any revision. */
export const STEP_BRIDGE_FILES_IF_REVISION_HEADER = "x-scarn-file-if-revision";

const filesPathSchema = z.string().min(1).max(512);
const filesIfRevisionSchema = z.number().int().min(0).optional();

export const filesListSortSchema = z.enum(["name", "modified"]);
export type FilesListSort = z.infer<typeof filesListSortSchema>;

/** Where a list page ends; pass a page's `nextAfter` back unchanged. */
export const filesListCursorSchema = z.object({
  type: z.enum(["folder", "file"]),
  name: z.string(),
  updatedAt: z.string(),
});
export type FilesListCursor = z.infer<typeof filesListCursorSchema>;

export const stepBridgeFilesListRequestSchema = z.object({
  folder: filesPathSchema,
  after: filesListCursorSchema.optional(),
  limit: z.number().int().min(1).max(200).optional(),
  sort: filesListSortSchema.optional(),
  q: z.string().max(512).optional(),
  kind: artifactKindSchema.optional(),
});
export type StepBridgeFilesListRequest = z.infer<
  typeof stepBridgeFilesListRequestSchema
>;

export const stepBridgeFilesPathRequestSchema = z.object({
  path: filesPathSchema,
});
export type StepBridgeFilesPathRequest = z.infer<
  typeof stepBridgeFilesPathRequestSchema
>;

export const stepBridgeFilesMoveRequestSchema = z.object({
  from: filesPathSchema,
  to: filesPathSchema,
});
export type StepBridgeFilesMoveRequest = z.infer<
  typeof stepBridgeFilesMoveRequestSchema
>;

/** `ifRevision` only with a single path. */
export const stepBridgeFilesDeleteRequestSchema = z.object({
  paths: z.array(filesPathSchema).min(1).max(200),
  ifRevision: filesIfRevisionSchema,
});
export type StepBridgeFilesDeleteRequest = z.infer<
  typeof stepBridgeFilesDeleteRequestSchema
>;

/** A project file as the bridge returns it (the API's file, unchanged). */
export const stepBridgeProjectFileSchema = z.object({
  id: z.string(),
  path: z.string(),
  name: z.string(),
  /** Goes up by one on every write; pass it back as `ifRevision`. */
  revision: z.number().int(),
  sizeBytes: z.number().int(),
  contentType: z.string(),
  kind: artifactKindSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  updatedByUserId: z.string().nullable(),
  updatedByTaskRunId: z.string().nullable(),
});
export type StepBridgeProjectFile = z.infer<typeof stepBridgeProjectFileSchema>;

export const stepBridgeProjectFolderSchema = z.object({
  type: z.literal("folder"),
  name: z.string(),
  path: z.string(),
  updatedAt: z.string(),
  fileCount: z.number().int(),
  sizeBytes: z.number().int(),
});
export type StepBridgeProjectFolder = z.infer<
  typeof stepBridgeProjectFolderSchema
>;

export const stepBridgeFilesListEntrySchema = z.discriminatedUnion("type", [
  stepBridgeProjectFolderSchema,
  stepBridgeProjectFileSchema.extend({ type: z.literal("file") }),
]);
export type StepBridgeFilesListEntry = z.infer<
  typeof stepBridgeFilesListEntrySchema
>;

/** Subfolders first, then files; `nextAfter` is null on the last page. */
export const stepBridgeFilesListResponseSchema = z.object({
  items: z.array(stepBridgeFilesListEntrySchema),
  nextAfter: filesListCursorSchema.nullable(),
});
export type StepBridgeFilesListResponse = z.infer<
  typeof stepBridgeFilesListResponseSchema
>;

export const stepBridgeFilesMoveResponseSchema = z.object({
  moved: z.array(
    z.object({ id: z.string(), from: z.string(), to: z.string() }),
  ),
});
export type StepBridgeFilesMoveResponse = z.infer<
  typeof stepBridgeFilesMoveResponseSchema
>;

/** The paths that held a file and no longer do, and the bytes they held. */
export const stepBridgeFilesDeleteResponseSchema = z.object({
  deleted: z.array(z.string()),
  bytesFreed: z.number().int(),
});
export type StepBridgeFilesDeleteResponse = z.infer<
  typeof stepBridgeFilesDeleteResponseSchema
>;

/**
 * The body of a refused files call: the API's problem body (`code`,
 * `message`, `meta`), or `stepBridgeErrorResponseSchema` (`error`) for the
 * bridge's own refusals.
 */
export const stepBridgeFilesErrorResponseSchema = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  code: z.string().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type StepBridgeFilesErrorResponse = z.infer<
  typeof stepBridgeFilesErrorResponseSchema
>;

/** One refused write of a store `apply`: its key and why. */
export const storeWriteFailureSchema = z.object({
  key: z.string(),
  code: z.string(),
});
export type StoreWriteFailure = z.infer<typeof storeWriteFailureSchema>;

/**
 * The body of every non-200 bridge response. `code` is the API's error code
 * when the bridge relays an API error, `meta` its meta, and `failures` a
 * refused store `apply`'s failing writes, as in the API's problem body.
 */
export const stepBridgeErrorResponseSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  failures: z.array(storeWriteFailureSchema).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type StepBridgeErrorResponse = z.infer<
  typeof stepBridgeErrorResponseSchema
>;
