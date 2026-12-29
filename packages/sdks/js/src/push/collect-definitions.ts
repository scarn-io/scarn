// The offline half of `pushFromDirectory`: turn a directory of definition files
// into the specs they export.
//
// Deliberately takes no token and makes no network call, so the same collection
// a real push performs can be exercised — and validated — with no server. The
// upsert half lives in `push-from-directory.ts`.

import { join, resolve } from "node:path";
import type { EnvironmentContent } from "../environments/define-environment";
import type { StepDefinitionSpec } from "../steps";
import {
  collectedConcurrencyGroups,
  type CollectedConcurrencyGroup,
} from "./collect-concurrency-groups";
import {
  collectedProjectConnectors,
  type CollectedProjectConnector,
} from "./collect-connectors";
import {
  collectFile,
  fileNameWithoutExtension,
  listSourceFiles,
} from "./collect-file";
import { mergeReferencedSteps } from "./collect-referenced-steps";
import {
  createCollectionState,
  type CollectionState,
} from "./collection-state";

export type { CollectedConcurrencyGroup } from "./collect-concurrency-groups";
export type { CollectedProjectConnector } from "./collect-connectors";

/** A named environment found while collecting, and the file it came from. */
export type CollectedEnvironment = {
  readonly name: string;
  readonly content: EnvironmentContent;
  /** The builder file's basename, e.g. `environments.ts`. */
  readonly sourceFile: string;
};

export type CollectedDefinitions = {
  /** Deduped by `key@vN`. */
  readonly steps: readonly StepDefinitionSpec[];
  /**
   * Exported `defineEnvironment` handles plus any handle a collected step
   * uses, deduped by name.
   */
  readonly environments: readonly CollectedEnvironment[];
  /**
   * Exported `defineConcurrencyGroup` handles plus any handle a collected
   * step or automation reaches, deduped by key.
   */
  readonly concurrencyGroups: readonly CollectedConcurrencyGroup[];
  /**
   * Exported `defineConnector` values plus any connector a collected step
   * mounts, except the SDK's own, deduped by id.
   */
  readonly connectors: readonly CollectedProjectConnector[];
};

/**
 * One source file that failed to import —
 * `collectDefinitionsFromDirectoryTolerant`'s per-file counterpart to a
 * `collectDefinitionsFromDirectory` throw. `key` is the file's own basename
 * (no extension).
 */
export type BrokenPipeline = {
  readonly key: string;
  readonly message: string;
};

export type TolerantCollectedDefinitions = CollectedDefinitions & {
  readonly brokenPipelines: readonly BrokenPipeline[];
};

function collectedEnvironments(state: CollectionState): CollectedEnvironment[] {
  return [...state.environments.values()].map(({ handle, sourceFile }) => ({
    name: handle.name,
    content: handle.content,
    sourceFile,
  }));
}

/**
 * Imports every `.ts`/`.js` file in `dir` (except the push script itself) and
 * collects the step definitions they export, plus every local step a
 * default-exported pipeline uses — so a step created inline in a pipeline,
 * or imported from a package, is published too. Referenced steps are merged
 * after every file's exports, deduped by identity and then by `key@vN` with
 * equal specs; a different spec under a taken key throws, naming both sites.
 *
 * Designed to run on the user's native runtime (bun, node-with-tsx, deno), NOT
 * inside a `bun --compile`'d binary — that runtime can't resolve scoped package
 * `exports` field remappings from external user files. `scarn pipelines
 * studio` works around this for its own compiled binary by never calling this
 * function in-process: `collectDefinitionsViaSubprocess` (in
 * `packages/worker/src/pipelines/pipeline-studio/infra/collect-definitions-via-subprocess.ts`)
 * spawns a real bun/tsx/deno subprocess that calls this exact function from
 * outside the compiled binary. Calling it directly, in-process, from inside a
 * compiled binary is still unsupported.
 *
 * Throws on the first bad file — a syntax error, a step-definition error, a
 * conflicting `defineCodeStep` key — aborting the
 * whole collection. That's the right behavior for `scarn pipelines push`
 * (this function's only real caller besides its own tests): pushing a
 * partially-collected directory would be worse than refusing to push at all.
 * `scarn pipelines studio` wants the opposite trade-off — see
 * `collectDefinitionsFromDirectoryTolerant` below.
 */
export async function collectDefinitionsFromDirectory(
  dir: string,
): Promise<CollectedDefinitions> {
  const { steps, environments, concurrencyGroups, connectors } =
    await collectDefinitionsForPush(dir);
  return { steps, environments, concurrencyGroups, connectors };
}

/**
 * `collectDefinitionsFromDirectory` plus the file each step came from, by
 * key, relative to the collected directory. `pushFromDirectory` names it in
 * server issues.
 */
export async function collectDefinitionsForPush(
  dir: string,
): Promise<CollectedDefinitions & { stepFiles: ReadonlyMap<string, string> }> {
  const absDir = resolve(dir);
  const sourceFiles = listSourceFiles(absDir);

  const state = createCollectionState();

  for (const file of sourceFiles) {
    await collectFile(join(absDir, file), absDir, state);
  }
  for (const referenced of state.referenced) {
    mergeReferencedSteps(state, referenced);
  }

  return {
    steps: [...state.stepMap.values()],
    environments: collectedEnvironments(state),
    concurrencyGroups: collectedConcurrencyGroups(state.concurrencyGroups),
    connectors: collectedProjectConnectors(state.connectors),
    stepFiles: state.stepFiles,
  };
}

/**
 * `collectDefinitionsFromDirectory`'s tolerant sibling, built for `scarn
 * pipelines studio`: one file failing to import (a syntax error, a
 * step-definition error, a conflicting `defineCodeStep` key, ...) is recorded as a
 * `BrokenPipeline` entry instead of aborting collection — every *other*
 * file's steps still come back usable, so one bad edit in the builder
 * directory doesn't blank the whole designer (see
 * `compute-studio-snapshot.ts`). A pipeline whose referenced steps can't be
 * merged is recorded the same way, under its file's name.
 */
export async function collectDefinitionsFromDirectoryTolerant(
  dir: string,
): Promise<TolerantCollectedDefinitions> {
  const absDir = resolve(dir);
  const sourceFiles = listSourceFiles(absDir);

  const state = createCollectionState();
  const brokenPipelines: BrokenPipeline[] = [];

  for (const file of sourceFiles) {
    try {
      await collectFile(join(absDir, file), absDir, state);
    } catch (error) {
      brokenPipelines.push({
        key: fileNameWithoutExtension(file),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  for (const referenced of state.referenced) {
    try {
      mergeReferencedSteps(state, referenced);
    } catch (error) {
      brokenPipelines.push({
        key: fileNameWithoutExtension(referenced.sourceFile),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    steps: [...state.stepMap.values()],
    environments: collectedEnvironments(state),
    concurrencyGroups: collectedConcurrencyGroups(state.concurrencyGroups),
    connectors: collectedProjectConnectors(state.connectors),
    brokenPipelines,
  };
}
