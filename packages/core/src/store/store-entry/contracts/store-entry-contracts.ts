import { z } from "zod";
import { anyJsonValueSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import {
  STORE_LIST_PAGE_SIZE,
  type StoreEntryEntity,
} from "../domain/store-entry";

const ifVersionSchema = z.number().int().min(0).optional();

export const storeSetWriteInputSchema = z.object({
  value: anyJsonValueSchema,
  ifVersion: ifVersionSchema,
  ttlSeconds: z.number().optional(),
});

export const storeDeleteWriteInputSchema = z.object({
  ifVersion: ifVersionSchema,
});

export const applyStoreWritesInputSchema = z.object({
  projectId: uuidV7Schema,
  namespace: z.string(),
  set: z.record(z.string(), storeSetWriteInputSchema).default({}),
  delete: z.record(z.string(), storeDeleteWriteInputSchema).default({}),
});

export type ApplyStoreWritesInput = z.input<typeof applyStoreWritesInputSchema>;

export const getStoreEntryInputSchema = z.object({
  projectId: uuidV7Schema,
  namespace: z.string(),
  key: z.string(),
});

export type GetStoreEntryInput = z.input<typeof getStoreEntryInputSchema>;

export const listStoreEntriesInputSchema = z.object({
  projectId: uuidV7Schema,
  namespace: z.string(),
  prefix: z.string().max(200).optional(),
  after: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(STORE_LIST_PAGE_SIZE).optional(),
});

export type ListStoreEntriesInput = z.input<typeof listStoreEntriesInputSchema>;

export const getStoreUsageInputSchema = z.object({
  projectId: uuidV7Schema,
});

export type GetStoreUsageInput = z.input<typeof getStoreUsageInputSchema>;

export const storeEntrySchema = z.object({
  namespace: z.string(),
  key: z.string(),
  value: anyJsonValueSchema,
  /** Goes up by one on every write; pass it back as `ifVersion`. */
  version: z.number().int(),
  /** The value's UTF-8 JSON size, counted toward the org's storage. */
  sizeBytes: z.number().int(),
  expiresAt: z.string().nullable(),
  updatedAt: z.string(),
  updatedByUserId: uuidV7Schema.nullable(),
  updatedByTaskRunId: uuidV7Schema.nullable(),
});

export type StoreEntryContract = z.infer<typeof storeEntrySchema>;

export const storeEntryPageSchema = z.object({
  items: z.array(storeEntrySchema),
  /** Pass as `after` for the next page; null on the last page. */
  nextAfter: z.string().nullable(),
});

export type StoreEntryPageContract = z.infer<typeof storeEntryPageSchema>;

export const appliedStoreWritesSchema = z.object({
  /** The entries the call's sets left, in key order. */
  written: z.array(storeEntrySchema),
  /** The keys the call deleted (whether or not they existed). */
  deleted: z.array(z.string()),
  /** The call's net change in live entries and stored bytes. */
  delta: z.object({ entries: z.number().int(), bytes: z.number().int() }),
});

export type AppliedStoreWritesContract = z.infer<
  typeof appliedStoreWritesSchema
>;

/** Live counts over unexpired entries, and the caps (`null` for none). */
export const storeUsageSchema = z.object({
  entries: z.number().int(),
  bytes: z.number().int(),
  limits: z.object({
    maxEntries: z.number().int().nullable(),
    maxStorageBytes: z.number().int().nullable(),
  }),
});

export type StoreUsageContract = z.infer<typeof storeUsageSchema>;

export const listStoreNamespacesInputSchema = z.object({
  projectId: uuidV7Schema,
});

export type ListStoreNamespacesInput = z.input<
  typeof listStoreNamespacesInputSchema
>;

/** A namespace holding at least one live entry, with its live counts. */
export const storeNamespaceSummarySchema = z.object({
  namespace: z.string(),
  entries: z.number().int(),
  bytes: z.number().int(),
});

export type StoreNamespaceSummaryContract = z.infer<
  typeof storeNamespaceSummarySchema
>;

const claimTokenSchema = z.string().trim().min(1);

/** A Task run's `get`: the run's claim token and the namespace and key. */
export const taskRunStoreGetInputSchema = z.object({
  claimToken: claimTokenSchema,
  namespace: z.string(),
  key: z.string(),
});

export type TaskRunStoreGetInput = z.input<typeof taskRunStoreGetInputSchema>;

/** A Task run's `list`: the run's claim token and a page of one namespace. */
export const taskRunStoreListInputSchema = z.object({
  claimToken: claimTokenSchema,
  namespace: z.string(),
  prefix: z.string().max(200).optional(),
  after: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(STORE_LIST_PAGE_SIZE).optional(),
});

export type TaskRunStoreListInput = z.input<typeof taskRunStoreListInputSchema>;

/** A Task run's `apply`: the run's claim token and one namespace's writes. */
export const taskRunStoreApplyInputSchema = z.object({
  claimToken: claimTokenSchema,
  namespace: z.string(),
  set: z.record(z.string(), storeSetWriteInputSchema).optional(),
  delete: z.record(z.string(), storeDeleteWriteInputSchema).optional(),
});

export type TaskRunStoreApplyInput = z.input<
  typeof taskRunStoreApplyInputSchema
>;

/** A Task run's `get`: the live entry, or null when missing or expired. */
export const taskRunStoreEntrySchema = z.object({
  entry: storeEntrySchema.nullable(),
});

export type TaskRunStoreEntryContract = z.infer<typeof taskRunStoreEntrySchema>;

export const storeEntryToContract = (
  entry: StoreEntryEntity,
): StoreEntryContract => ({
  namespace: entry.namespace,
  key: entry.key,
  value: entry.value,
  version: entry.version,
  sizeBytes: entry.sizeBytes,
  expiresAt: entry.expiresAt?.toISOString() ?? null,
  updatedAt: entry.updatedAt.toISOString(),
  updatedByUserId: entry.updatedByUserId,
  updatedByTaskRunId: entry.updatedByTaskRunId,
});
