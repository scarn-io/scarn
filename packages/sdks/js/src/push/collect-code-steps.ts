/** Registers collected `kind: "code"` steps and rewrites their live `fn` into a pushable `sourceFile`. */
import { join, relative } from "node:path";
import type { StepDefinitionSpec } from "../steps";
import { toStepSpec } from "../steps/step-handle";
import type { CollectionState } from "./collection-state";
import { PIPELINE_BUILDER_DIR } from "./pipeline-builder-dir";

/**
 * Records a code step under its `key` and throws when the key is already
 * taken by a step with a different `fn` — the worker
 * finds a code step by `key` alone, so a shared key must mean one function.
 */
export function registerCodeStep(
  state: CollectionState,
  spec: StepDefinitionSpec,
  sourceFile: string,
): void {
  const fn = spec.entrypoint?.fn;
  if (spec.kind !== "code" || !fn) return;

  const existing = state.codeSteps.get(spec.key);
  if (!existing) {
    state.codeSteps.set(spec.key, { fn, sourceFile });
    return;
  }
  if (existing.fn !== fn) {
    throw new Error(
      `Code step "${spec.key}" is defined with different fn references ` +
        `(${existing.sourceFile} and ${sourceFile}). ` +
        `A code step is found by key alone, so give each code step a unique key.`,
    );
  }
}

/**
 * For a `kind === "code"` spec: records `sourceFile` — the file that defines
 * the step, relative to the repo root as `PIPELINE_BUILDER_DIR/<file>`, since
 * `absDir` (the directory being collected) is always `PIPELINE_BUILDER_DIR`
 * itself — as `entrypointJson`, and strips the live `fn` reference (it can
 * never be serialized into the push request). Every kind comes back as a
 * plain spec (`toStepSpec`), never as the callable handle, so the result
 * survives `JSON.stringify`.
 *
 * Deliberately does *not* use `process.cwd()`: `scarn pipelines push` and
 * `studio` both spawn their collecting subprocess with `cwd` already set to
 * `PIPELINE_BUILDER_DIR` (so the subprocess's own runtime/lockfile detection
 * resolves correctly), which previously made `relative(process.cwd(), ...)`
 * collapse to a bare filename with no `PIPELINE_BUILDER_DIR` prefix — the
 * worker then joined that bare filename onto the workspace root and looked
 * in the wrong place (`ERR_MODULE_NOT_FOUND`). Anchoring on `absDir` instead
 * is correct regardless of the calling process's cwd.
 */
export function resolveCodeStepEntrypoint(
  spec: StepDefinitionSpec,
  absoluteFilePath: string,
  absDir: string,
): StepDefinitionSpec {
  if (spec.kind !== "code") return toStepSpec(spec);

  if (!spec.entrypoint?.fn) {
    throw new Error(
      `Code step "${spec.key}" (kind: "code") has no entrypoint.fn. ` +
        `Build it with defineCodeStep({ fn, ... }) from "@scarn/sdk/steps".`,
    );
  }

  const resolved = toStepSpec(spec);
  delete resolved.entrypoint;
  resolved.entrypointJson = {
    sourceFile: join(PIPELINE_BUILDER_DIR, relative(absDir, absoluteFilePath)),
  };
  return resolved;
}
