/**
 * `defineLibraryEntry`: a ready-made bundle of steps, and optionally a
 * pipeline and an automation, that a project installs under a base key.
 *
 * `build(options, { baseKey, key })` returns ordinary SDK definitions. Every
 * step key comes from `key(suffix)` (`<baseKey>-<suffix>`), and the pipeline
 * and automation take `baseKey` itself, so one entry can be installed twice
 * under different base keys without a collision.
 */
import { TAG } from "../brands";
import type { z } from "zod";
import type { AutomationDefinition } from "../automations/types";
import type { StepCatalog } from "../contracts/pipeline-document";
import type { StepDefinitionSpec } from "../steps/define-step";
import type { PipelineDefinition } from "../pipelines/define-pipeline";
import { stepHasSideEffects } from "../contracts/pipeline-document";
import { AuthoringError } from "../pipelines/errors";

/** Base keys and step keys: lowercase letters, digits and `-`. */
export const LIBRARY_KEY_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export type LibraryBuildContext = {
  readonly baseKey: string;
  /** `<baseKey>-<suffix>`: the key of one of the entry's steps. */
  readonly key: (suffix: string) => string;
};

export type LibraryBuild = {
  readonly steps: readonly StepDefinitionSpec[];
  readonly pipeline?: PipelineDefinition;
  readonly automation?: AutomationDefinition;
};

export type LibraryEntryConfig<S extends z.ZodType> = {
  /** Who publishes the entry; `scarn` for the SDK's own. */
  readonly publisher: string;
  readonly key: string;
  readonly name: string;
  /** One sentence for a card. */
  readonly pitch: string;
  readonly descriptionMarkdown: string;
  readonly tags: readonly string[];
  /** The base key an install takes unless the member picks another. */
  readonly defaultBaseKey: string;
  readonly options: S;
  /** Options that build a working example; tests and previews use them. */
  readonly exampleOptions: z.input<S>;
  /**
   * Method syntax on purpose: it keeps every entry assignable to the
   * catalog's `LibraryEntry`, whatever its options. `buildLibraryEntry`
   * parses the options with `options` before calling it.
   */
  build(options: z.output<S>, context: LibraryBuildContext): LibraryBuild;
};

export type LibraryEntry<S extends z.ZodType = z.ZodType> =
  LibraryEntryConfig<S> & { readonly [TAG]: "library_entry" };

export function defineLibraryEntry<S extends z.ZodType>(
  config: LibraryEntryConfig<S>,
): LibraryEntry<S> {
  for (const field of ["key", "defaultBaseKey"] as const) {
    if (!LIBRARY_KEY_PATTERN.test(config[field])) {
      throw new AuthoringError(
        "LIBRARY_KEY_INVALID",
        `Library entry "${config.key}": ${field} must match ${String(LIBRARY_KEY_PATTERN)}.`,
      );
    }
  }
  return { ...config, [TAG]: "library_entry" };
}

/** The entry's reference for publishing and installs: `<publisher>/<key>`. */
export function libraryEntryRef(entry: LibraryEntry): string {
  return `${entry.publisher}/${entry.key}`;
}

/** `key(suffix)` for `baseKey`. */
export function libraryStepKey(baseKey: string, suffix: string): string {
  return `${baseKey}-${suffix}`;
}

/**
 * Builds `entry` under `baseKey` (the entry's `defaultBaseKey` when
 * omitted) from raw options: parses them with the entry's schema, then
 * checks that every step key is `<baseKey>-<suffix>` and the pipeline and
 * automation are keyed `baseKey`. Throws when any of that fails.
 */
export function buildLibraryEntry(
  entry: LibraryEntry,
  input: { readonly options: unknown; readonly baseKey?: string },
): LibraryBuild {
  const baseKey = input.baseKey ?? entry.defaultBaseKey;
  const fail = (message: string): never => {
    throw new AuthoringError(
      "LIBRARY_ENTRY_INVALID",
      `Library entry "${libraryEntryRef(entry)}" as "${baseKey}": ${message}`,
    );
  };
  if (!LIBRARY_KEY_PATTERN.test(baseKey)) {
    fail(`the base key must match ${String(LIBRARY_KEY_PATTERN)}.`);
  }
  const parsed = entry.options.safeParse(input.options);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") ?? "";
    fail(`options${path ? `.${path}` : ""}: ${issue?.message ?? "invalid"}`);
  }
  const built = entry.build(parsed.data, {
    baseKey,
    key: (suffix) => {
      if (!LIBRARY_KEY_PATTERN.test(suffix)) {
        fail(
          `step key suffix "${suffix}" must match ${String(LIBRARY_KEY_PATTERN)}.`,
        );
      }
      return libraryStepKey(baseKey, suffix);
    },
  });
  const seen = new Set<string>();
  for (const step of built.steps) {
    if (!step.key.startsWith(`${baseKey}-`)) {
      fail(`step "${step.key}" isn't keyed from the base key.`);
    }
    if (seen.has(step.key)) fail(`two steps are keyed "${step.key}".`);
    seen.add(step.key);
  }
  if (built.pipeline !== undefined && built.pipeline.key !== baseKey) {
    fail(`the pipeline is keyed "${built.pipeline.key}", not the base key.`);
  }
  if (built.automation !== undefined && built.automation.key !== baseKey) {
    fail(
      `the automation is keyed "${built.automation.key}", not the base key.`,
    );
  }
  return built;
}

/** The contracts of a build's steps, by key, as the validators take them. */
export function libraryBuildStepCatalog(build: LibraryBuild): StepCatalog {
  return Object.fromEntries(
    build.steps.map((step) => [
      step.key,
      {
        inputSchema: step.inputSchemaJson ?? true,
        resultSchema:
          step.kind === "user_defined" && step.resultSchemaJson === null
            ? null
            : (step.resultSchemaJson ?? true),
        errors: [...(step.errors ?? [])],
        sideEffects: stepHasSideEffects(step),
      },
    ]),
  );
}
