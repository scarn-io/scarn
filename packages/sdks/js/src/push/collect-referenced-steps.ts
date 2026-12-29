/** Collects the unexported local steps a default-exported pipeline uses, after every file's exports are in. */
import { TAG } from "../brands";
import { isDeepStrictEqual } from "node:util";
import type { AnyEnvironmentHandle } from "../environments/define-environment";
import type { StepDefinitionSpec } from "../steps";
import { stepEnvironmentHandle, toStepSpec } from "../steps/step-handle";
import { isStepDefinitionSpec } from "./code-step-lookup";
import { environmentEntriesForFile } from "./collect-environments";
import {
  concurrencyGroupEntriesForFile,
  reachedConcurrencyGroupHandles,
  type FoundConcurrencyGroup,
} from "./collect-concurrency-groups";
import {
  connectorEntriesForFile,
  mountedProjectConnectors,
} from "./collect-connectors";
import {
  stepMapKey,
  type CollectionState,
  type ReferencedSteps,
} from "./collection-state";
import { PIPELINE_BUILDER_DIR } from "./pipeline-builder-dir";

/**
 * The local steps a default-exported `definePipeline` result uses, read from
 * its non-enumerable `localSteps`. Undefined for any other default export.
 */
export function referencedStepsOf(
  // eslint-disable-next-line local/no-unknown-parameter-type -- a module's default export
  value: unknown,
  sourceFile: string,
): ReferencedSteps | undefined {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return undefined;
  }
  const pipeline = value as {
    [TAG]?: unknown;
    key?: unknown;
    localSteps?: unknown;
  };
  if (
    pipeline[TAG] !== "pipeline_document" ||
    typeof pipeline.key !== "string" ||
    !Array.isArray(pipeline.localSteps)
  ) {
    return undefined;
  }
  return {
    sourceFile,
    pipelineKey: pipeline.key,
    steps: pipeline.localSteps.filter(isStepDefinitionSpec),
  };
}

/**
 * Folds one pipeline's referenced steps into `state`. A step that is also
 * exported is already collected. A code step must be exported, since the
 * worker re-imports it by file. A step whose key is already taken by a
 * different spec throws, naming both source sites. Checks everything before
 * changing `state`, so a failure rejects the whole pipeline.
 */
export function mergeReferencedSteps(
  state: CollectionState,
  { sourceFile, pipelineKey, steps }: ReferencedSteps,
): void {
  const site = `${sourceFile} (pipeline "${pipelineKey}")`;
  const additions = new Map<string, StepDefinitionSpec>();
  const environmentHandles: {
    handle: AnyEnvironmentHandle;
    exported: boolean;
  }[] = [];
  const groupHandles: FoundConcurrencyGroup[] = [];
  const reachedSteps: StepDefinitionSpec[] = [];

  for (const step of steps) {
    if (state.exportedSteps.has(step)) continue;
    if (step.kind === "code") {
      throw new Error(
        `Code step "${step.key}" is used by ${site} but isn't exported. ` +
          `The worker loads a code step from the file that exports it, so ` +
          `export it from a file in ${PIPELINE_BUILDER_DIR}.`,
      );
    }
    const resolved = toStepSpec(step);
    const mapKey = stepMapKey(resolved);
    const conflict = [...state.stepMap, ...additions].find(
      ([existingKey, existing]) =>
        existing.key === resolved.key &&
        (existingKey !== mapKey || !isDeepStrictEqual(existing, resolved)),
    );
    if (conflict !== undefined) {
      const [conflictKey] = conflict;
      const otherSite = state.stepSites.get(conflictKey) ?? site;
      throw new Error(
        `Step "${resolved.key}" is defined twice with different specs ` +
          `(${otherSite} and ${site}). ` +
          `Give each step a unique key, or define it once and import it.`,
      );
    }
    if (state.stepMap.has(mapKey)) continue;
    additions.set(mapKey, resolved);
    reachedSteps.push(step);
    const handle = stepEnvironmentHandle(step);
    if (handle) environmentHandles.push({ handle, exported: false });
    for (const group of reachedConcurrencyGroupHandles(step)) {
      groupHandles.push({ handle: group, exported: false });
    }
  }

  const environmentEntries = environmentEntriesForFile(
    state,
    environmentHandles,
    sourceFile,
  );
  const concurrencyGroupEntries = concurrencyGroupEntriesForFile(
    state.concurrencyGroups,
    groupHandles,
    sourceFile,
  );
  const connectorEntries = connectorEntriesForFile(
    state.connectors,
    mountedProjectConnectors(reachedSteps).map((connector) => ({
      connector,
      exported: false,
    })),
    sourceFile,
  );

  for (const [mapKey, spec] of additions) {
    state.stepMap.set(mapKey, spec);
    state.stepSites.set(mapKey, site);
    state.stepFiles.set(mapKey, sourceFile);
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
}
