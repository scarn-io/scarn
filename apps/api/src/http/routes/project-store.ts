import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { applyStoreWrites } from "@scarn/core/store/store-entry/application/apply-store-writes";
import { getStoreEntry } from "@scarn/core/store/store-entry/application/get-store-entry";
import { getStoreUsage } from "@scarn/core/store/store-entry/application/get-store-usage";
import { listStoreEntries } from "@scarn/core/store/store-entry/application/list-store-entries";
import { listStoreNamespaces } from "@scarn/core/store/store-entry/application/list-store-namespaces";
import {
  appliedStoreWritesSchema,
  storeDeleteWriteInputSchema,
  storeEntryPageSchema,
  storeEntrySchema,
  storeNamespaceSummarySchema,
  storeSetWriteInputSchema,
  storeUsageSchema,
} from "@scarn/core/store/store-entry/contracts/store-entry-contracts";
import type { StoreActor } from "@scarn/core/store/store-entry/domain/store-actor";
import {
  STORE_ERROR_CODES,
  STORE_KEY_MAX_LENGTH,
  STORE_MAX_WRITES_PER_APPLY,
  STORE_NAMESPACE_MAX_LENGTH,
  STORE_SECRET_PREFIXES,
  STORE_TTL_MAX_SECONDS,
  STORE_TTL_MIN_SECONDS,
  STORE_VALUE_MAX_BYTES,
} from "@scarn/core/store/store-entry/domain/store-entry";
import { STORE_LIST_PAGE_SIZE } from "@scarn/core/store/store-entry/contracts/store-entry-limits";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { createAuthenticated } from "./authenticated";
import { stdErrors } from "./task-run-route-helpers";

const projectParamsSchema = z.object({
  projectId: uuidV7Schema,
});

const namespaceParamsSchema = projectParamsSchema.extend({
  namespace: z.string(),
});

const entryParamsSchema = namespaceParamsSchema.extend({
  key: z.string(),
});

const listStoreEntriesQuerySchema = z.object({
  namespace: z.string(),
  prefix: z.string().max(200).optional(),
  after: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(STORE_LIST_PAGE_SIZE).optional(),
});

const deleteStoreEntryQuerySchema = z.object({
  ifVersion: z.coerce.number().int().min(0).optional(),
});

const applyStoreWritesBodySchema = z.object({
  set: z.record(z.string(), storeSetWriteInputSchema).optional(),
  delete: z.record(z.string(), storeDeleteWriteInputSchema).optional(),
});

/**
 * The entry's key, decoded from the request's last path segment. Elysia
 * leaves `%2F` encoded in path params, so a key holding `/` would not
 * round-trip through `params.key`.
 */
const keyFromRequest = (request: Request): string => {
  const segment = new URL(request.url).pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new CoreValidationError(
      "The store key is not valid percent-encoded text",
      STORE_ERROR_CODES.keyInvalid,
    );
  }
};

const entryInput = (
  params: z.input<typeof entryParamsSchema>,
  request: Request,
) => ({
  ...entryParamsSchema.parse(params),
  key: keyFromRequest(request),
});

const userActor = (userAuthz: UserAuthorizationService): StoreActor => ({
  kind: "user",
  userAuthz,
});

const NAMESPACE_RULE = `A namespace is 1–${String(STORE_NAMESPACE_MAX_LENGTH)} characters of a-z, 0-9, \`.\`, \`_\`, \`:\` or \`-\` (else 422 \`STORE_NAMESPACE_INVALID\`).`;
const KEY_RULE = `A key is 1–${String(STORE_KEY_MAX_LENGTH)} characters of printable text and may contain \`/\`; percent-encode it as one path segment (else 422 \`STORE_KEY_INVALID\`).`;
const IF_VERSION_RULE =
  "`ifVersion` makes the write conditional: `0` means only if the key doesn't exist, any other number only if the entry is still at that version; a mismatch writes nothing and fails with 409 `STORE_VERSION_CONFLICT`.";
const WRITE_LIMITS = `A value is any JSON of at most ${String(STORE_VALUE_MAX_BYTES)} bytes serialized (else \`STORE_VALUE_TOO_LARGE\`), and no string in it, object keys included, may start with a credential prefix (${STORE_SECRET_PREFIXES.map((prefix) => `\`${prefix}\``).join(", ")}; else \`STORE_VALUE_LOOKS_LIKE_SECRET\`). \`ttlSeconds\` is ${String(STORE_TTL_MIN_SECONDS)}–${String(STORE_TTL_MAX_SECONDS)} (else \`STORE_TTL_INVALID\`); an expired entry reads as missing.`;
const CAP_REFUSALS =
  "A write that would take the project past its plan's entry cap fails with 409 `STORE_PROJECT_FULL` and `meta: { current, limit }` in entries; one that would grow the org's stored bytes past its plan's storage cap fails with 402 `USAGE_LIMIT_EXCEEDED_STORAGE` and `meta: { current, limit }` in bytes. Refused writes change nothing.";

/**
 * A project's key–value store, managed by people: list namespaces and
 * entries, read, set and delete one key, `apply` several writes all or
 * nothing, and read usage. Reads need `store:read`, writes `store:write`.
 * Writes commit before the response. See `docs/adr/0036-project-store.md`.
 */
export const createProjectStoreRoutes = (appContext: AppContext) => {
  const deps = {
    storeEntryRepo: appContext.storeEntryRepo,
    projectRepo: appContext.projectRepo,
    usageMeterRepo: appContext.usageMeterRepo,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    timeProvider: appContext.timeProvider,
  };

  return new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/store",
      {
        params: projectParamsSchema,
        query: listStoreEntriesQuerySchema,
        response: responseSchemas({
          200: storeEntryPageSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectStoreEntries",
          tags: ["Project store"],
          description: `Lists one namespace's live (unexpired) entries, with their values, in byte order of key. \`prefix\` keeps keys that start with it; \`after\` starts after that key. Returns at most \`limit\` (default and maximum ${String(STORE_LIST_PAGE_SIZE)}) entries and \`nextAfter\`, the last key on the page when there may be more (pass it as \`after\`), else null. ${NAMESPACE_RULE} Needs \`store:read\` on the project.`,
        },
      },
      async ({ params, query, auth }) =>
        await listStoreEntries(
          userActor(auth.userAuthz),
          {
            ...projectParamsSchema.parse(params),
            ...listStoreEntriesQuerySchema.parse(query),
          },
          deps,
        ),
    )
    .get(
      "/projects/:projectId/store/namespaces",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: z.array(storeNamespaceSummarySchema),
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectStoreNamespaces",
          tags: ["Project store"],
          description:
            "Lists the project's store namespaces that hold at least one live (unexpired) entry, in byte order, each with its live `entries` count and `bytes`. A namespace exists only while it holds an entry. Needs `store:read` on the project.",
        },
      },
      async ({ params, auth }) =>
        await listStoreNamespaces(
          userActor(auth.userAuthz),
          projectParamsSchema.parse(params),
          deps,
        ),
    )
    .get(
      "/projects/:projectId/store/usage",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: storeUsageSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectStoreUsage",
          tags: ["Project store"],
          description:
            "Returns the project store's live `entries` and `bytes`, counted over unexpired entries, and `limits`: `maxEntries`, the plan's entry cap per project, and `maxStorageBytes`, the org's storage cap, which store bytes share with artifacts, logs and sessions. A limit is `null` when the plan has none. Needs `store:read` on the project.",
        },
      },
      async ({ params, auth }) =>
        await getStoreUsage(
          userActor(auth.userAuthz),
          projectParamsSchema.parse(params),
          deps,
        ),
    )
    .get(
      "/projects/:projectId/store/:namespace/:key",
      {
        params: entryParamsSchema,
        response: responseSchemas({
          200: storeEntrySchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectStoreEntry",
          tags: ["Project store"],
          description: `Reads one entry: its value, \`version\`, size, expiry and who wrote it last. A missing or expired key is 404 \`STORE_ENTRY_NOT_FOUND\`. ${NAMESPACE_RULE} ${KEY_RULE} Needs \`store:read\` on the project.`,
        },
      },
      async ({ params, request, auth }) => {
        const input = entryInput(params, request);
        const entry = await getStoreEntry(
          userActor(auth.userAuthz),
          input,
          deps,
        );
        if (!entry) {
          throw new ResourceNotFoundError("Store entry", input.key);
        }
        return entry;
      },
    )
    .put(
      "/projects/:projectId/store/:namespace/:key",
      {
        params: entryParamsSchema,
        body: storeSetWriteInputSchema,
        response: responseSchemas({
          200: storeEntrySchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "setProjectStoreEntry",
          tags: ["Project store"],
          description: `Sets one entry to \`value\`, committed before the response, and returns the entry with its new \`version\`. ${IF_VERSION_RULE} ${WRITE_LIMITS} ${CAP_REFUSALS} A refused write's body lists it in \`failures: [{ key, code }]\`. ${NAMESPACE_RULE} ${KEY_RULE} Needs \`store:write\` on the project.`,
        },
      },
      async ({ params, body, request, auth }) => {
        const { projectId, namespace, key } = entryInput(params, request);
        const applied = await applyStoreWrites(
          userActor(auth.userAuthz),
          { projectId, namespace, set: { [key]: body } },
          deps,
        );
        const [written] = applied.written;
        if (!written) {
          throw new ResourceNotFoundError("Store entry", key);
        }
        return written;
      },
    )
    .delete(
      "/projects/:projectId/store/:namespace/:key",
      {
        params: entryParamsSchema,
        query: deleteStoreEntryQuerySchema,
        response: responseSchemas({
          200: appliedStoreWritesSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "deleteProjectStoreEntry",
          tags: ["Project store"],
          description: `Deletes one entry, committed before the response. Deleting a missing key succeeds; \`delta.entries\` is \`-1\` when an entry was removed and \`0\` when there was none. ${IF_VERSION_RULE} ${NAMESPACE_RULE} ${KEY_RULE} Needs \`store:write\` on the project.`,
        },
      },
      async ({ params, query, request, auth }) => {
        const { projectId, namespace, key } = entryInput(params, request);
        const deletion = storeDeleteWriteInputSchema.parse(
          deleteStoreEntryQuerySchema.parse(query),
        );
        return await applyStoreWrites(
          userActor(auth.userAuthz),
          { projectId, namespace, delete: { [key]: deletion } },
          deps,
        );
      },
    )
    .post(
      "/projects/:projectId/store/:namespace/writes",
      {
        params: namespaceParamsSchema,
        body: applyStoreWritesBodySchema,
        response: responseSchemas({
          200: appliedStoreWritesSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "applyProjectStoreWrites",
          tags: ["Project store"],
          description: `Applies several sets and deletes to one namespace all or nothing: every write commits in one transaction, or none does. \`set\` and \`delete\` map keys to their writes; each write takes its own \`ifVersion\` (and a set its \`ttlSeconds\`). At most ${String(STORE_MAX_WRITES_PER_APPLY)} writes per call (else 422 \`STORE_TOO_MANY_WRITES\`), and a key may not be in both \`set\` and \`delete\` (\`STORE_DUPLICATE_KEY\`). Every write is checked and every refusal collected: the response lists each failing key in \`failures: [{ key, code }]\`, with status 409 when they are all \`STORE_VERSION_CONFLICT\` and 422 otherwise; its \`code\` is the failures' code when they share one, else \`STORE_WRITES_REFUSED\`. ${IF_VERSION_RULE} ${WRITE_LIMITS} ${CAP_REFUSALS} The entry cap counts the call's net new keys. Returns the entries the sets left, the deleted keys and the call's net change in live entries and bytes. ${NAMESPACE_RULE} Needs \`store:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await applyStoreWrites(
          userActor(auth.userAuthz),
          {
            ...namespaceParamsSchema.parse(params),
            set: body.set ?? {},
            delete: body.delete ?? {},
          },
          deps,
        ),
    );
};
