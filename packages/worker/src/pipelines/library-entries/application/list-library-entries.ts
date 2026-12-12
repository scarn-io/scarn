/**
 * The library entries the studio offers, read from `@scarn/sdk/library`'s
 * `libraryCatalog`, and what their cards and detail pages show.
 *
 * The studio writes one `<base key>.ts` module per Use, and `scarn pipelines
 * build` compiles that module's single default export to `<base key>.json`.
 * An entry that builds both a pipeline and an automation would need two
 * documents under the same key, so the studio leaves it out.
 */
import { z } from "zod";
import {
  buildLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  type LibraryBuild,
  type LibraryEntry,
} from "@scarn/sdk/library";

/** What the module a Use writes default-exports. */
export type LibraryEntryKind = "pipeline" | "automation";

export type LibraryEntryTarget = {
  kind: LibraryEntryKind;
  /** The base key: the file name and the pipeline's or automation's key. */
  key: string;
};

/**
 * One top-level option, as the Use dialog asks for it. A `json` value is
 * typed as JSON; every other value is sent as the string typed.
 */
export type LibraryEntryParameter = {
  key: string;
  label: string;
  description: string | null;
  type: "text" | "textarea" | "json";
  required: boolean;
  placeholder: string | null;
};

/**
 * The kind of what `build` returns, or null when it builds nothing. A setup
 * builds a pipeline and an automation with one key; it's a pipeline here, the
 * document its module default-exports.
 */
export function libraryBuildKind(build: LibraryBuild): LibraryEntryKind | null {
  if (build.pipeline !== undefined) return "pipeline";
  if (build.automation !== undefined) return "automation";
  return null;
}

/** The kind an entry's example build has, or null when it can't be written. */
export function libraryEntryKind(entry: LibraryEntry): LibraryEntryKind | null {
  return libraryBuildKind(
    buildLibraryEntry(entry, { options: entry.exampleOptions }),
  );
}

/** Every entry the studio can write, in catalog order. */
export function listLibraryEntries(): readonly LibraryEntry[] {
  return libraryCatalog.filter((entry) => libraryEntryKind(entry) !== null);
}

/** `key` is the entry's key; the studio only lists `scarn`'s own entries. */
export function findLibraryEntry(key: string): LibraryEntry | undefined {
  return listLibraryEntries().find((entry) => entry.key === key);
}

/** The step keys `entry` builds under `baseKey` with `options`. */
export function libraryEntryStepKeys(
  entry: LibraryEntry,
  baseKey: string,
  // eslint-disable-next-line local/no-unknown-parameter-type -- raw options; buildLibraryEntry parses them with the entry's own schema
  options: unknown = entry.exampleOptions,
): string[] {
  return buildLibraryEntry(entry, { options, baseKey }).steps.map(
    (step) => step.key,
  );
}

type JsonSchemaProperty = {
  type?: unknown;
  format?: unknown;
  description?: unknown;
};

/** `appAccessInstructions` → `App access instructions`. */
function labelOf(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

// eslint-disable-next-line local/no-unknown-parameter-type -- any JSON example value
function placeholderOf(example: unknown): string | null {
  if (example === undefined) return null;
  return typeof example === "string" ? example : JSON.stringify(example);
}

/** The entry's top-level options, read from their JSON schema. */
export function libraryEntryParameters(
  entry: LibraryEntry,
): LibraryEntryParameter[] {
  const schema = z.toJSONSchema(entry.options, {
    io: "input",
    unrepresentable: "any",
  }) as { properties?: Record<string, JsonSchemaProperty>; required?: string[] };
  const required = new Set(schema.required ?? []);
  const examples = (entry.exampleOptions ?? {}) as Record<string, unknown>;
  return Object.entries(schema.properties ?? {}).map(([key, property]) => {
    const example = examples[key];
    const isString = property.type === "string";
    const singleLine =
      typeof property.format === "string" ||
      (typeof example === "string" && !/\s/.test(example));
    return {
      key,
      label: labelOf(key),
      description:
        typeof property.description === "string" ? property.description : null,
      type: !isString ? "json" : singleLine ? "text" : "textarea",
      required: required.has(key),
      placeholder: placeholderOf(example),
    };
  });
}

/** What an entry's gallery card shows. */
export type LibraryEntryCard = {
  key: string;
  /** `<publisher>/<key>`. */
  ref: string;
  name: string;
  pitch: string;
  tags: string[];
  /** What a Use writes, under the entry's default base key. */
  entry: LibraryEntryTarget;
  stepCount: number;
  parameters: LibraryEntryParameter[];
};

/** What an entry's detail page shows, before its preview and conflicts. */
export type LibraryEntryDescription = LibraryEntryCard & {
  descriptionMarkdown: string;
  stepKeys: string[];
};

export function toLibraryEntryCard(entry: LibraryEntry): LibraryEntryCard {
  const build = buildLibraryEntry(entry, { options: entry.exampleOptions });
  return {
    key: entry.key,
    ref: libraryEntryRef(entry),
    name: entry.name,
    pitch: entry.pitch,
    tags: [...entry.tags],
    entry: {
      kind: libraryBuildKind(build) ?? "pipeline",
      key: entry.defaultBaseKey,
    },
    stepCount: build.steps.length,
    parameters: libraryEntryParameters(entry),
  };
}

export function describeLibraryEntry(
  entry: LibraryEntry,
): LibraryEntryDescription {
  return {
    ...toLibraryEntryCard(entry),
    descriptionMarkdown: entry.descriptionMarkdown,
    stepKeys: libraryEntryStepKeys(entry, entry.defaultBaseKey),
  };
}
