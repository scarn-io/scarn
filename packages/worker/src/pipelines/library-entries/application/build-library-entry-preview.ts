/**
 * Builds what a library entry's detail page shows before it is used: the
 * entry's module, rendered with its example options under its default base
 * key, written into a throwaway builder directory, built with
 * `buildPipelineDocuments` and read back with `computeStudioState`. That is
 * the path the studio's file watcher takes after "Use" writes the file, so
 * the preview matches what the user gets.
 *
 * The throwaway directory borrows the real builder directory's dependencies
 * through a `node_modules` symlink, and copies its `package.json`,
 * `tsconfig.json` and the names of its lockfiles (empty) so the same runtime
 * is detected.
 */
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PipelineGraphSnapshot } from "@scarn/pipeline-studio-ui";
import type { Grant, StepDefinitionSpec } from "@scarn/sdk/definitions/steps";
import { createLazyLogger } from "@scarn/observability/logging/host";
import { buildPipelineDocuments } from "../../pipeline-definitions/application/build-pipeline-documents";
import { computeStudioState } from "../../pipeline-studio/application/compute-studio-snapshot";
import type { LibraryEntry } from "@scarn/sdk/library";
import {
  libraryEntryStepKeys,
  toLibraryEntryCard,
} from "./list-library-entries";
import { renderLibraryEntryModule } from "./render-library-entry-module";

const logger = createLazyLogger({
  name: "@scarn/worker",
  scope: "library-entries",
});

const COPIED_CONFIG_FILES = ["package.json", "tsconfig.json"] as const;
const LOCKFILES = [
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "deno.lock",
  "deno.json",
] as const;

/** What a step's detail panel shows. */
export type LibraryEntryStepPreview = {
  key: string;
  name: string;
  description: string | null;
  prompt: string | null;
  environment: StepDefinitionSpec["environment"];
  /** `null` when the step uses the shared read-write default. */
  repo: StepDefinitionSpec["repo"] | null;
  grants: Grant[];
  /** The step's `turns`; null in default mode, where a hand-over ends it. */
  turns: { until: "finished"; max: number } | null;
  inputSchema: Record<string, unknown> | null;
  resultSchema: Record<string, unknown> | null;
};

export type LibraryEntryPreview = {
  /**
   * The pipeline's graph; `null` for an automation entry, or when the
   * entry failed to build.
   */
  pipeline: PipelineGraphSnapshot | null;
  /** Every step the module exports, in build order. */
  steps: LibraryEntryStepPreview[];
  /** Build and validation errors. Empty for a healthy entry. */
  errors: string[];
};

export type BuildLibraryEntryPreviewOptions = {
  /** The real builder directory, whose dependencies the build borrows. */
  builderDir: string;
  cliVersion: string;
};

function toStepPreview(step: StepDefinitionSpec): LibraryEntryStepPreview {
  return {
    key: step.key,
    name: step.name,
    description: step.description,
    prompt: step.prompt,
    environment: step.environment,
    repo: step.repo ?? null,
    grants: (step.grants ?? []).map((grant) => ({ ...grant })),
    turns:
      step.maxTurns == null ? null : { until: "finished", max: step.maxTurns },
    inputSchema: step.inputSchemaJson,
    resultSchema: step.resultSchemaJson,
  };
}

function makePreviewDir(builderDir: string): string {
  const dir = mkdtempSync(join(tmpdir(), "scarn-library-preview-"));
  const nodeModules = join(builderDir, "node_modules");
  if (existsSync(nodeModules)) {
    symlinkSync(nodeModules, join(dir, "node_modules"), "dir");
  }
  for (const file of COPIED_CONFIG_FILES) {
    if (existsSync(join(builderDir, file))) {
      copyFileSync(join(builderDir, file), join(dir, file));
    }
  }
  for (const file of LOCKFILES) {
    if (existsSync(join(builderDir, file))) writeFileSync(join(dir, file), "");
  }
  return dir;
}

export async function buildLibraryEntryPreview(
  libraryEntry: LibraryEntry,
  options: BuildLibraryEntryPreviewOptions,
): Promise<LibraryEntryPreview> {
  const dir = makePreviewDir(options.builderDir);
  try {
    const { entry } = toLibraryEntryCard(libraryEntry);
    const file = join(dir, `${entry.key}.ts`);
    writeFileSync(
      file,
      renderLibraryEntryModule(libraryEntry, {
        cliVersion: options.cliVersion,
      }),
    );
    const build = await buildPipelineDocuments({
      builderDir: dir,
      files: [file],
    });
    const errors = build.files.flatMap((report) => report.errors);
    const built = build.files.find((report) => report.key === entry.key);
    if (built?.kind !== undefined && built.kind !== entry.kind) {
      errors.push(
        `${entry.key}: the library entry builds a ${entry.kind}, but the file exports a ${built.kind}.`,
      );
    }

    const { snapshot, steps } = await computeStudioState(dir);
    if (snapshot.status === "error") errors.push(snapshot.message);
    const pipeline =
      snapshot.status === "ok" && entry.kind === "pipeline"
        ? (snapshot.pipelines.find((p) => p.key === entry.key) ?? null)
        : null;
    if (snapshot.status === "ok") {
      errors.push(
        ...snapshot.brokenPipelines.map(
          (broken) => `${broken.key}: ${broken.message}`,
        ),
      );
    }

    const byKey = new Map(steps.map((step) => [step.key, step]));
    return {
      pipeline,
      steps: libraryEntryStepKeys(libraryEntry, entry.key).flatMap((key) => {
        const step = byKey.get(key);
        return step ? [toStepPreview(step)] : [];
      }),
      errors,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export type LibraryEntryPreviewCache = {
  get(entry: LibraryEntry): Promise<LibraryEntryPreview>;
};

/**
 * Builds each entry's preview once per `entry key + CLI version` and
 * keeps it for the life of the process. A preview that failed to build isn't
 * kept, so it is retried on the next request (after `bun install`, say).
 */
export function createLibraryEntryPreviewCache(
  options: BuildLibraryEntryPreviewOptions,
): LibraryEntryPreviewCache {
  const cache = new Map<string, Promise<LibraryEntryPreview>>();
  return {
    get(libraryEntry) {
      const cacheKey = `${libraryEntry.key}@${options.cliVersion}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const pending = (async () => {
        let kept = false;
        try {
          const preview = await buildLibraryEntryPreview(
            libraryEntry,
            options,
          );
          kept =
            preview.errors.length === 0 &&
            (toLibraryEntryCard(libraryEntry).entry.kind === "automation" ||
              preview.pipeline !== null);
          if (!kept) {
            logger.warn(
              { libraryEntry: libraryEntry.key, errors: preview.errors },
              "Library entry preview failed to build",
            );
          }
          return preview;
        } finally {
          if (!kept) cache.delete(cacheKey);
        }
      })();
      cache.set(cacheKey, pending);
      return pending;
    },
  };
}
