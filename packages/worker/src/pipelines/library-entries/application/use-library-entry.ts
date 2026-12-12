/**
 * "Use" a library entry: write its module (see
 * `render-library-entry-module.ts`) into the pipeline-builder directory as
 * `<base key>.ts`. The studio's file watcher builds and shows it from there.
 *
 * Every key the module defines comes from the base key: the pipeline or
 * automation takes it, and each step takes `<base key>-<suffix>`. A base key
 * the caller picks must be free, along with every step key it gives;
 * otherwise the write is refused. With no base key, the entry's default is
 * used, or the next free `<default>-N` (highest suffix + 1). Pipelines,
 * automations and the files in the directory share one key space. An
 * existing file is never overwritten.
 */
import { linkSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import {
  buildLibraryEntry,
  LIBRARY_KEY_PATTERN,
  type LibraryEntry,
} from "@scarn/sdk/library";
import {
  libraryEntryKind,
  libraryEntryStepKeys,
  type LibraryEntryTarget,
} from "./list-library-entries";
import { renderLibraryEntryModule } from "./render-library-entry-module";

export type LibraryEntryConflicts = {
  /** The entry's default base key is already a pipeline, automation or file. */
  baseKeyTaken: boolean;
  /** Step keys the default base key would give that already exist. */
  takenStepKeys: string[];
  /** The base key a Use with none picked writes: the default, or the next free `-N`. */
  nextBaseKey: string;
};

/** What's already defined in the builder directory. */
export type ExistingBuilderDefinitions = {
  stepKeys: Iterable<string>;
  /** Pipeline and automation keys. */
  entryKeys: Iterable<string>;
};

export type UseLibraryEntryInput = {
  builderDir: string;
  cliVersion: string;
  /** The entry's default, or the next free `-N` of it, when omitted. */
  baseKey?: string;
  options: unknown;
  existing: ExistingBuilderDefinitions;
};

export type UseLibraryEntryResult =
  | { ok: true; file: string; entry: LibraryEntryTarget }
  | {
      ok: false;
      reason: "keys-taken";
      takenKeys: string[];
      message: string;
    }
  | { ok: false; reason: "invalid-options"; message: string };

const MAX_WRITE_ATTEMPTS = 5;

const AUTOMATION_JSON_SUFFIX = ".automation.json";

/**
 * Keys of the `.ts`, `<key>.json` and `<key>.automation.json` files in the
 * builder directory.
 */
function listFileKeys(builderDir: string): string[] {
  return readdirSync(builderDir)
    .filter((file) => file.endsWith(".ts") || file.endsWith(".json"))
    .map((file) =>
      file.endsWith(AUTOMATION_JSON_SUFFIX)
        ? file.slice(0, -AUTOMATION_JSON_SUFFIX.length)
        : file.slice(0, -extname(file).length),
    );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `base` when `isFree`, otherwise `base-N` from one past the highest suffix in use. */
export function nextFreeBaseKey(
  base: string,
  taken: ReadonlySet<string>,
  isFree: (key: string) => boolean = (key) => !taken.has(key),
): string {
  if (isFree(base)) return base;
  const suffix = new RegExp(`^${escapeRegExp(base)}-(\\d+)$`);
  let max = 1;
  for (const key of taken) {
    const match = suffix.exec(key);
    if (match) max = Math.max(max, Number(match[1]));
  }
  for (let n = max + 1; ; n += 1) {
    const candidate = `${base}-${String(n)}`;
    if (isFree(candidate)) return candidate;
  }
}

type TakenKeys = { entryKeys: Set<string>; stepKeys: Set<string> };

function takenKeys(
  builderDir: string,
  existing: ExistingBuilderDefinitions,
): TakenKeys {
  return {
    entryKeys: new Set([...existing.entryKeys, ...listFileKeys(builderDir)]),
    stepKeys: new Set(existing.stepKeys),
  };
}

/** Every key `baseKey` would take that's already taken. */
function keysTakenBy(
  baseKey: string,
  stepKeys: readonly string[],
  taken: TakenKeys,
): string[] {
  return [
    ...(taken.entryKeys.has(baseKey) ? [baseKey] : []),
    ...stepKeys.filter((key) => taken.stepKeys.has(key)),
  ];
}

function nextFreeFor(
  entry: LibraryEntry,
  // eslint-disable-next-line local/no-unknown-parameter-type -- raw options; buildLibraryEntry parses them with the entry's own schema
  options: unknown,
  taken: TakenKeys,
): string {
  return nextFreeBaseKey(
    entry.defaultBaseKey,
    taken.entryKeys,
    (key) =>
      keysTakenBy(key, libraryEntryStepKeys(entry, key, options), taken)
        .length === 0,
  );
}

export function checkLibraryEntryConflicts(
  entry: LibraryEntry,
  builderDir: string,
  existing: ExistingBuilderDefinitions,
): LibraryEntryConflicts {
  const taken = takenKeys(builderDir, existing);
  return {
    baseKeyTaken: taken.entryKeys.has(entry.defaultBaseKey),
    takenStepKeys: libraryEntryStepKeys(entry, entry.defaultBaseKey).filter(
      (key) => taken.stepKeys.has(key),
    ),
    nextBaseKey: nextFreeFor(entry, entry.exampleOptions, taken),
  };
}

/**
 * Writes `content` to `path` only if nothing is there yet: the full content
 * goes to a temp file first, then a hard link publishes it in one step and
 * fails with `EEXIST` rather than replace an existing file.
 */
function writeFileExclusive(path: string, content: string): boolean {
  const tmp = `${path}.${String(process.pid)}.${crypto.randomUUID()}.tmp`;
  writeFileSync(tmp, content, "utf8");
  try {
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function keysTakenResult(
  baseKey: string,
  takenKeysList: string[],
): Extract<UseLibraryEntryResult, { reason: "keys-taken" }> {
  return {
    ok: false,
    reason: "keys-taken",
    takenKeys: takenKeysList,
    message: `The base key "${baseKey}" would reuse keys that already exist in the pipeline builder: ${takenKeysList.join(", ")}. Pick another base key, or rename or remove them.`,
  };
}

export function useLibraryEntry(
  entry: LibraryEntry,
  input: UseLibraryEntryInput,
): UseLibraryEntryResult {
  const kind = libraryEntryKind(entry);
  if (kind === null) {
    return {
      ok: false,
      reason: "invalid-options",
      message: `The studio can't write "${entry.key}": it builds neither a pipeline nor an automation.`,
    };
  }
  if (
    input.baseKey !== undefined &&
    !LIBRARY_KEY_PATTERN.test(input.baseKey)
  ) {
    return {
      ok: false,
      reason: "invalid-options",
      message: `The base key may only contain lowercase letters, digits and '-', and must start with a letter or digit.`,
    };
  }
  try {
    buildLibraryEntry(entry, {
      options: input.options,
      baseKey: input.baseKey ?? entry.defaultBaseKey,
    });
  } catch (error) {
    return {
      ok: false,
      reason: "invalid-options",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const taken = takenKeys(input.builderDir, input.existing);
  let baseKey = input.baseKey ?? nextFreeFor(entry, input.options, taken);
  for (let attempt = 1; ; attempt += 1) {
    const conflicts = keysTakenBy(
      baseKey,
      libraryEntryStepKeys(entry, baseKey, input.options),
      taken,
    );
    if (conflicts.length > 0) return keysTakenResult(baseKey, conflicts);

    const file = `${baseKey}.ts`;
    const source = renderLibraryEntryModule(entry, {
      cliVersion: input.cliVersion,
      baseKey,
      options: input.options,
    });
    if (writeFileExclusive(join(input.builderDir, file), source)) {
      return { ok: true, file, entry: { kind, key: baseKey } };
    }
    if (input.baseKey !== undefined) {
      return keysTakenResult(baseKey, [baseKey]);
    }
    if (attempt >= MAX_WRITE_ATTEMPTS) {
      throw new Error(
        `Couldn't find a free file name for library entry "${entry.key}".`,
      );
    }
    taken.entryKeys.add(baseKey);
    baseKey = nextFreeFor(entry, input.options, taken);
  }
}
