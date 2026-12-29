/**
 * Finds the environments a directory of definition files defines or
 * reaches: exported `defineEnvironment` handles, and handles a step was
 * given without the file exporting them.
 */
import { isDeepStrictEqual } from "node:util";
import type { AnyEnvironmentHandle } from "../environments/define-environment";
import { stepEnvironmentHandle } from "../steps/step-handle";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import { stepsInModule } from "./code-step-lookup";

export type CollectedEnvironmentEntry = {
  readonly handle: AnyEnvironmentHandle;
  readonly sourceFile: string;
  /** False when only a step reached it; an exporting file then takes over `sourceFile`. */
  readonly exported: boolean;
};

/**
 * Every environment handle a module reaches: its exported handles, then the
 * handles its exported steps were given and that it doesn't export.
 */
export function environmentHandlesInModule(
  mod: Readonly<Record<string, unknown>>,
): { handle: AnyEnvironmentHandle; exported: boolean }[] {
  const found = new Map<AnyEnvironmentHandle, boolean>();
  for (const [exportName, value] of Object.entries(mod)) {
    if (exportName !== "default" && isEnvironmentHandle(value)) {
      found.set(value, true);
    }
  }
  for (const step of stepsInModule(mod)) {
    const handle = stepEnvironmentHandle(step);
    if (handle && !found.has(handle)) found.set(handle, false);
  }
  return [...found].map(([handle, exported]) => ({ handle, exported }));
}

/**
 * The environment entries one file adds or updates. Throws when a name is
 * already taken by different content; the same handle, or another handle
 * with equal content, seen again is fine. Reads `state` without changing it,
 * so a conflict rejects the whole file.
 */
export function environmentEntriesForFile(
  state: {
    readonly environments: ReadonlyMap<string, CollectedEnvironmentEntry>;
  },
  found: readonly { handle: AnyEnvironmentHandle; exported: boolean }[],
  sourceFile: string,
): CollectedEnvironmentEntry[] {
  const entries = new Map<string, CollectedEnvironmentEntry>();
  for (const { handle, exported } of found) {
    const existing =
      entries.get(handle.name) ?? state.environments.get(handle.name);
    if (existing === undefined) {
      entries.set(handle.name, { handle, sourceFile, exported });
      continue;
    }
    if (
      existing.handle !== handle &&
      !isDeepStrictEqual(existing.handle.content, handle.content)
    ) {
      throw new Error(
        `Environment "${handle.name}" is defined twice with different content ` +
          `(${existing.sourceFile} and ${sourceFile}). ` +
          `Give each environment a unique name, or define it once and import it.`,
      );
    }
    if (exported && !existing.exported) {
      entries.set(handle.name, { handle, sourceFile, exported });
    }
  }
  return [...entries.values()];
}
