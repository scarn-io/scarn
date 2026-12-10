/**
 * Finds the named concurrency groups a directory of definition files
 * defines or reaches: exported `defineConcurrencyGroup` handles, and handles
 * a step or automation was given without the file exporting them.
 *
 * A step handle or automation keeps the groups it was given in a
 * non-enumerable `concurrencyGroupHandles` array, so push can find them
 * without them becoming spec fields.
 */
import { isDeepStrictEqual } from "node:util";
import {
  isConcurrencyGroupHandle,
  reachedConcurrencyGroupHandles,
  type ConcurrencyGroupContent,
  type ConcurrencyGroupHandle,
} from "../definitions/concurrency-groups/define-concurrency-group";

/** A named concurrency group found while collecting, and the file it came from. */
export type CollectedConcurrencyGroup = {
  readonly key: string;
  readonly content: ConcurrencyGroupContent;
  /** The builder file's basename, e.g. `concurrency.ts`. */
  readonly sourceFile: string;
};

export type FoundConcurrencyGroup = {
  readonly handle: ConcurrencyGroupHandle;
  readonly exported: boolean;
};

export type CollectedConcurrencyGroupEntry = {
  readonly handle: ConcurrencyGroupHandle;
  readonly sourceFile: string;
  /** False when only a step or automation reached it; an exporting file then takes over `sourceFile`. */
  readonly exported: boolean;
};

/** Collected groups by key. */
export type ConcurrencyGroupEntries = Map<
  string,
  CollectedConcurrencyGroupEntry
>;

export {
  CONCURRENCY_GROUP_HANDLES,
  attachConcurrencyGroupHandles,
  reachedConcurrencyGroupHandles,
} from "../definitions/concurrency-groups/define-concurrency-group";

/**
 * Every group handle a module reaches: its exported handles, then the
 * handles its exported steps and default export were given and that it
 * doesn't export.
 */
export function concurrencyGroupHandlesInModule(
  mod: Readonly<Record<string, unknown>>,
  steps: readonly object[],
): FoundConcurrencyGroup[] {
  const found = new Map<ConcurrencyGroupHandle, boolean>();
  for (const [exportName, value] of Object.entries(mod)) {
    if (exportName !== "default" && isConcurrencyGroupHandle(value)) {
      found.set(value, true);
    }
  }
  for (const value of [...steps, mod["default"]]) {
    for (const handle of reachedConcurrencyGroupHandles(value)) {
      if (!found.has(handle)) found.set(handle, false);
    }
  }
  return [...found].map(([handle, exported]) => ({ handle, exported }));
}

/**
 * The group entries one file adds or updates. Throws when a key is already
 * taken by a different definition; the same handle, or another handle with
 * an equal definition, seen again is fine. Reads `collected` without
 * changing it, so a conflict rejects the whole file.
 */
export function concurrencyGroupEntriesForFile(
  collected: ConcurrencyGroupEntries,
  found: readonly FoundConcurrencyGroup[],
  sourceFile: string,
): CollectedConcurrencyGroupEntry[] {
  const entries: ConcurrencyGroupEntries = new Map();
  for (const { handle, exported } of found) {
    const existing = entries.get(handle.key) ?? collected.get(handle.key);
    if (existing === undefined) {
      entries.set(handle.key, { handle, sourceFile, exported });
      continue;
    }
    if (
      existing.handle !== handle &&
      !isDeepStrictEqual(existing.handle.content, handle.content)
    ) {
      throw new Error(
        `Concurrency group "${handle.key}" is defined twice with different settings ` +
          `(${existing.sourceFile} and ${sourceFile}). ` +
          `Give each group a unique key, or define it once and import it.`,
      );
    }
    if (exported && !existing.exported) {
      entries.set(handle.key, { handle, sourceFile, exported });
    }
  }
  return [...entries.values()];
}

export function collectedConcurrencyGroups(
  collected: ConcurrencyGroupEntries,
): CollectedConcurrencyGroup[] {
  return [...collected.values()].map(({ handle, sourceFile }) => ({
    key: handle.key,
    content: handle.content,
    sourceFile,
  }));
}
