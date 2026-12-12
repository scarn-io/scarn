import { z } from "zod";
import { anyJsonValueSchema } from "@scarn/core/common/contracts/json";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import {
  setupDefinitionKinds,
  setupStates,
} from "../domain/setup-entity";

/** A key a setup owns or owned; `ownedUntil` is when a push took it over. */
export const setupKeySchema = z.object({
  definitionKind: z.enum(setupDefinitionKinds),
  key: z.string(),
  ownedSince: z.iso.datetime(),
  ownedUntil: z.iso.datetime().nullable(),
});

const setupBaseShape = {
  id: uuidV7Schema,
  projectId: uuidV7Schema,
  /** The base key the setup's definitions' keys derive from. */
  key: z.string(),
  /** The builder session whose Save last wrote the setup. */
  conversationId: uuidV7Schema.nullable(),
  state: z.enum(setupStates),
  createdByUserId: uuidV7Schema.nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  keys: z.array(setupKeySchema),
  /**
   * Whether the server's `@scarn/sdk` is newer than the version the setup
   * was built with, so Upgrade would rebuild it (decision 21). Only a live,
   * active library setup can be upgraded; for any other it is false.
   */
  upgradeAvailable: z.boolean(),
};

/** A setup as the API returns it. */
export const setupSchema = z.discriminatedUnion("kind", [
  z.object({
    ...setupBaseShape,
    kind: z.literal("library"),
    /** `<publisher>/<entry>`, e.g. `scarn/jira-import`. */
    entryRef: z.string(),
    versionSpec: z.string(),
    resolvedVersion: z.string(),
    options: anyJsonValueSchema,
  }),
  z.object({
    ...setupBaseShape,
    kind: z.literal("custom"),
    /** The library entry it was forked from; null when built from scratch. */
    entryRef: z.string().nullable(),
    resolvedVersion: z.string().nullable(),
  }),
]);

/**
 * The setup that owns a listed pipeline or automation (decision 29); null
 * when no setup owns it, i.e. it is in git.
 */
export const setupOwnerSchema = z
  .object({
    id: uuidV7Schema,
    /** The setup's base key, e.g. `bug-repro`. */
    key: z.string(),
    kind: z.enum(["library", "custom"]),
    state: z.enum(setupStates),
    upgradeAvailable: z.boolean(),
  })
  .nullable();

/**
 * The setup a push took a key over from (decision 17); null when no setup
 * owned the key.
 */
export const takenOverFromSchema = z
  .object({
    setupId: uuidV7Schema,
    /** The setup's base key, e.g. `jira-import`. */
    setupKey: z.string(),
    /**
     * True when this takeover left the setup owning nothing, so it is now
     * `graduated` (decision 18).
     */
    graduated: z.boolean(),
  })
  .nullable();

/**
 * A setup as SDK code: the files that, pushed from a repo, define what the
 * setup owns now.
 */
export const setupCodeSchema = z.object({
  files: z.array(
    z.object({
      /** Relative to the definitions directory, e.g. `bug-repro.ts`. */
      path: z.string(),
      contents: z.string(),
    }),
  ),
});

export type SetupContract = z.infer<typeof setupSchema>;
export type SetupCodeContract = z.infer<typeof setupCodeSchema>;
export type TakenOverFromContract = NonNullable<
  z.infer<typeof takenOverFromSchema>
>;
export type SetupKeyContract = z.infer<typeof setupKeySchema>;
export type SetupOwnerContract = z.infer<typeof setupOwnerSchema>;
