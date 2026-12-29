/** Lists a definition directory's source files and folds each one's exports into a collection. */
import { readdirSync } from "node:fs";
import { relative } from "node:path";
import { pathToFileURL } from "node:url";
import { isStepDefinitionSpec, stepsInModule } from "./code-step-lookup";
import {
  environmentEntriesForFile,
  environmentHandlesInModule,
} from "./collect-environments";
import {
  concurrencyGroupEntriesForFile,
  concurrencyGroupHandlesInModule,
} from "./collect-concurrency-groups";
import {
  connectorEntriesForFile,
  connectorsInModule,
} from "./collect-connectors";
import {
  registerCodeStep,
  resolveCodeStepEntrypoint,
} from "./collect-code-steps";
import { referencedStepsOf } from "./collect-referenced-steps";
import { stepMapKey, type CollectionState } from "./collection-state";

/**
 * Files that drive a push or the pipeline-builder studio rather than
 * declaring definitions themselves.
 */
const INTERNAL_SCRIPT_NAMES = new Set([
  "push.ts",
  "push.mjs",
  "push.js",
  ".scarn-studio-collect.mjs",
  ".scarn-build.ts",
]);

async function importModule(path: string): Promise<Record<string, unknown>> {
  return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
}

/**
 * `.ts`/`.js` files in `dir` that declare definitions — excludes internal
 * scripts. Sorted, since `readdirSync` order depends on the filesystem and
 * push order follows it.
 */
export function listSourceFiles(absDir: string): string[] {
  const allFiles = readdirSync(absDir)
    .filter((file) => file.endsWith(".ts") || file.endsWith(".js"))
    .sort();
  return allFiles.filter((file) => !INTERNAL_SCRIPT_NAMES.has(file));
}

/** Strips a source file's extension for use as a best-effort display key. */
export function fileNameWithoutExtension(file: string): string {
  return file.replace(/\.(ts|js)$/, "");
}

/**
 * Imports one source file and folds whatever it exports into `state` — the
 * per-file body shared by both `collectDefinitionsFromDirectory` (which lets a
 * throw here propagate straight out) and
 * `collectDefinitionsFromDirectoryTolerant` (which catches it per file).
 *
 * Code steps the module exports are registered first, so a key conflict
 * rejects the whole file before any of it is kept.
 */
export async function collectFile(
  absoluteFilePath: string,
  absDir: string,
  state: CollectionState,
): Promise<void> {
  const mod = await importModule(absoluteFilePath);
  const sourceFile = relative(absDir, absoluteFilePath);

  const environmentEntries = environmentEntriesForFile(
    state,
    environmentHandlesInModule(mod),
    sourceFile,
  );
  const concurrencyGroupEntries = concurrencyGroupEntriesForFile(
    state.concurrencyGroups,
    concurrencyGroupHandlesInModule(mod, stepsInModule(mod)),
    sourceFile,
  );
  const connectorEntries = connectorEntriesForFile(
    state.connectors,
    connectorsInModule(mod, stepsInModule(mod)),
    sourceFile,
  );

  for (const step of stepsInModule(mod)) {
    registerCodeStep(state, step, absoluteFilePath);
  }

  for (const entry of environmentEntries) {
    state.environments.set(entry.handle.name, entry);
  }
  for (const entry of concurrencyGroupEntries) {
    state.concurrencyGroups.set(entry.handle.key, entry);
  }
  for (const entry of connectorEntries) {
    state.connectors.set(entry.id, entry);
  }

  for (const [exportName, value] of Object.entries(mod)) {
    if (exportName === "default" || !isStepDefinitionSpec(value)) continue;
    state.exportedSteps.add(value);
    const resolved = resolveCodeStepEntrypoint(value, absoluteFilePath, absDir);
    const mapKey = stepMapKey(resolved);
    state.stepMap.set(mapKey, resolved);
    if (!state.stepSites.has(mapKey)) {
      state.stepSites.set(mapKey, `${sourceFile} (export "${exportName}")`);
      state.stepFiles.set(mapKey, sourceFile);
    }
  }

  const referenced = referencedStepsOf(mod["default"], sourceFile);
  if (referenced !== undefined) state.referenced.push(referenced);
}
