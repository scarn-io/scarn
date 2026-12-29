/**
 * Step handles: what `defineStep` and `defineCodeStep` return.
 *
 * A handle is a function with the step's `StepDefinitionSpec` fields copied
 * onto it as enumerable properties, so it reads like the spec (`step.key`,
 * `step.inputSchemaJson`, ...) and can also be called. Calling a handle means
 * "go to this step with these args" in a pipeline; it records a target and
 * runs nothing.
 *
 * A function doesn't survive `JSON.stringify` or `structuredClone`, so
 * anything that copies or sends a step converts it with `toStepSpec` first.
 */
import { makeHandle, stepCall, stepNode } from "../pipelines/handles";
import { registerStepSource } from "../pipelines/registry";
import type { PipelineStep } from "../pipelines/types";
import { BUILT_IN_ERRORS } from "../contracts/pipeline-document/built-ins";
import type {
  StepConcurrency,
  StepConcurrencySetting,
  StepDefinitionSpec,
  StepLogs,
  StepRetryEntry,
  StepTurns,
} from "./define-step";
import type { AnyEnvironmentHandle } from "../environments/define-environment";
import {
  attachConcurrencyGroupHandles,
  isConcurrencyGroupHandle,
  type ConcurrencyGroupHandle,
} from "../concurrency-groups/define-concurrency-group";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import { AuthoringError } from "../pipelines/errors";

export type StepHandle<
  TInput = unknown,
  TResult = unknown,
  TErrors extends string = string,
> = PipelineStep<TInput, TResult, TErrors> & Omit<StepDefinitionSpec, "errors">;

/**
 * Checks a step's declared error names: non-empty and unique, the same rules
 * the server applies on upsert.
 */
export function compileStepErrors(
  stepKey: string,
  errors: readonly string[] | undefined,
): string[] {
  const names = [...(errors ?? [])];
  const seen = new Set<string>();
  for (const name of names) {
    if (name.trim() === "") {
      throw new AuthoringError(
        "STEP_ERROR_NAME_EMPTY",
        `Step "${stepKey}": error names must not be empty.`,
      );
    }
    if (seen.has(name)) {
      throw new AuthoringError(
        "STEP_ERROR_NAME_DUPLICATE",
        `Step "${stepKey}": error "${name}" is declared more than once.`,
      );
    }
    seen.add(name);
  }
  return names;
}

/**
 * Checks a step's `retry` policy the way the server does on upsert: each
 * entry names at least one built-in or declared error, and `maxAttempts`
 * is a positive integer.
 */
export function compileStepRetry(
  stepKey: string,
  retry: readonly StepRetryEntry[] | undefined,
  errors: readonly string[],
): StepRetryEntry[] {
  const known = new Set<string>([...BUILT_IN_ERRORS, ...errors]);
  return (retry ?? []).map((entry) => {
    if (entry.on.length === 0) {
      throw new AuthoringError(
        "STEP_RETRY_INVALID",
        `Step "${stepKey}": each retry must name an error.`,
      );
    }
    const unknown = entry.on.find((name) => !known.has(name));
    if (unknown !== undefined) {
      throw new AuthoringError(
        "STEP_RETRY_ERROR_UNKNOWN",
        `Step "${stepKey}": retry names "${unknown}", which is neither a built-in error nor one the step declares.`,
      );
    }
    if (!Number.isInteger(entry.maxAttempts) || entry.maxAttempts <= 0) {
      throw new AuthoringError(
        "STEP_RETRY_INVALID",
        `Step "${stepKey}": retry maxAttempts must be a positive integer.`,
      );
    }
    return { on: [...entry.on], maxAttempts: entry.maxAttempts };
  });
}

/**
 * Checks a step's `turns` and returns the spec field for it: `maxTurns` is
 * `turns.max`, a positive integer as the server checks on upsert. Omitted
 * compiles to no field (default mode). A step with `grantRequests` needs
 * `turns`, since asking for access pauses the Task.
 */
export function compileStepTurns(
  stepKey: string,
  turns: StepTurns | undefined,
  options: { grantRequests: boolean },
): { maxTurns: number } | Record<never, never> {
  if (turns === undefined) {
    if (options.grantRequests) {
      throw new AuthoringError(
        "STEP_TURNS_REQUIRED",
        `Step "${stepKey}": Features.grantRequests() needs turns: { until: "finished", max: N }. Asking for access pauses the Task until a person decides, and only a step with turns can pause.`,
      );
    }
    return {};
  }
  if ((turns.until as string) !== "finished") {
    throw new AuthoringError(
      "STEP_TURNS_INVALID",
      `Step "${stepKey}": turns.until must be "finished".`,
    );
  }
  if (!Number.isInteger(turns.max) || turns.max <= 0) {
    throw new AuthoringError(
      "STEP_TURNS_INVALID",
      `Step "${stepKey}": turns.max must be a positive integer.`,
    );
  }
  return { maxTurns: turns.max };
}

/** The spec fields a step's `concurrency` setting compiles to, and the group handles it names. */
export type CompiledStepConcurrency = {
  fields: { concurrency?: StepConcurrency; concurrencyGroups?: string[] };
  handles: ConcurrencyGroupHandle[];
};

const MAX_STEP_CONCURRENCY_GROUPS = 2;

/**
 * Checks a step's `concurrency` setting the way the server does on upsert:
 * at most one inline limit and at most two `defineConcurrencyGroup` handles,
 * with no key named twice. The inline limit compiles to `concurrency`, the
 * handles to `concurrencyGroups` keys. Omitted compiles to no fields.
 */
export function compileStepConcurrency(
  stepKey: string,
  setting: StepConcurrencySetting | undefined,
): CompiledStepConcurrency {
  if (setting === undefined) return { fields: {}, handles: [] };
  const entries: readonly unknown[] = Array.isArray(setting)
    ? setting
    : [setting];
  const limits: StepConcurrency[] = [];
  const handles: ConcurrencyGroupHandle[] = [];
  for (const entry of entries) {
    if (isConcurrencyGroupHandle(entry)) {
      if (handles.some((handle) => handle.key === entry.key)) {
        throw new AuthoringError(
          "STEP_CONCURRENCY_GROUP_DUPLICATE",
          `Step "${stepKey}": concurrency names group "${entry.key}" more than once.`,
        );
      }
      handles.push(entry);
    } else if (typeof entry === "object" && entry !== null) {
      limits.push(
        compileStepConcurrencyLimit(stepKey, entry as StepConcurrency),
      );
    } else {
      throw new AuthoringError(
        "STEP_CONCURRENCY_INVALID",
        `Step "${stepKey}": each concurrency entry must be a limit ({ max, waiting }) or a defineConcurrencyGroup handle.`,
      );
    }
  }
  if (limits.length > 1) {
    throw new AuthoringError(
      "STEP_CONCURRENCY_INVALID",
      `Step "${stepKey}": concurrency may have at most one inline limit.`,
    );
  }
  if (handles.length > MAX_STEP_CONCURRENCY_GROUPS) {
    throw new AuthoringError(
      "STEP_CONCURRENCY_INVALID",
      `Step "${stepKey}": concurrency may name at most ${String(MAX_STEP_CONCURRENCY_GROUPS)} concurrency groups.`,
    );
  }
  const [limit] = limits;
  return {
    fields: {
      ...(limit !== undefined ? { concurrency: limit } : {}),
      ...(handles.length > 0
        ? { concurrencyGroups: handles.map((handle) => handle.key) }
        : {}),
    },
    handles,
  };
}

/**
 * Checks an inline limit: `max` an integer ≥ 1, `waiting` an integer ≥ 0,
 * and `per` `"workItem"` or `"project"`. A per-work-item limit compiles
 * without `per`, as before it existed.
 */
function compileStepConcurrencyLimit(
  stepKey: string,
  concurrency: StepConcurrency,
): StepConcurrency {
  if (!Number.isInteger(concurrency.max) || concurrency.max < 1) {
    throw new AuthoringError(
      "STEP_CONCURRENCY_INVALID",
      `Step "${stepKey}": concurrency max must be an integer of at least 1.`,
    );
  }
  if (!Number.isInteger(concurrency.waiting) || concurrency.waiting < 0) {
    throw new AuthoringError(
      "STEP_CONCURRENCY_INVALID",
      `Step "${stepKey}": concurrency waiting must be a non-negative integer.`,
    );
  }
  const per: unknown = concurrency.per;
  if (per !== undefined && per !== "workItem" && per !== "project") {
    throw new AuthoringError(
      "STEP_CONCURRENCY_INVALID",
      `Step "${stepKey}": concurrency per must be "workItem" or "project".`,
    );
  }
  return {
    max: concurrency.max,
    waiting: concurrency.waiting,
    ...(per === "project" ? { per } : {}),
  };
}

/**
 * Checks a code step's `logs` and returns the spec field for it, or nothing
 * for the default `always`, so a step that doesn't change it pushes the same
 * spec as before.
 */
export function compileStepLogs(
  stepKey: string,
  logs: StepLogs | undefined,
): { logs: StepLogs } | Record<never, never> {
  if (logs === undefined) return {};
  const archive: string = logs.archive;
  if (archive !== "always" && archive !== "on-failure") {
    throw new AuthoringError(
      "STEP_LOGS_INVALID",
      `Step "${stepKey}": logs.archive must be "always" or "on-failure".`,
    );
  }
  return logs.archive === "always" ? {} : { logs: { archive: logs.archive } };
}

/**
 * Wraps a compiled spec in a callable handle. `name` is set with
 * `Object.defineProperty` because a function's own `name` is read-only. The
 * pipeline chain methods are non-enumerable, so they aren't spec fields.
 *
 * `environmentHandle` is the `defineEnvironment` handle the step was given,
 * kept as a non-enumerable `environmentHandle` property so push can find
 * environments that aren't exported. `concurrencyGroupHandles` are the
 * `defineConcurrencyGroup` handles from its `concurrency`, kept the same way,
 * and `connectors` are the connectors it mounts (`mountedConnectors`), so
 * push can find project connectors no file exports. `toStepSpec` drops them.
 */
export function toStepHandle(
  spec: StepDefinitionSpec,
  reached: {
    environmentHandle?: AnyEnvironmentHandle | undefined;
    concurrencyGroupHandles?: readonly ConcurrencyGroupHandle[];
    connectors?: readonly object[];
  } = {},
): StepHandle {
  const {
    environmentHandle,
    concurrencyGroupHandles = [],
    connectors = [],
  } = reached;
  const node = stepNode(spec);
  const call = stepCall(node);
  const { name, ...rest } = spec;
  Object.defineProperty(call, "name", {
    value: name,
    enumerable: true,
  });
  Object.assign(call, rest);
  if (environmentHandle !== undefined) {
    Object.defineProperty(call, "environmentHandle", {
      value: environmentHandle,
      enumerable: false,
    });
  }
  attachConcurrencyGroupHandles(call, concurrencyGroupHandles);
  if (connectors.length > 0) {
    Object.defineProperty(call, "mountedConnectors", {
      value: Object.freeze([...connectors]),
      enumerable: false,
    });
  }
  registerStepSource(node, call);
  return makeHandle(call, node) as unknown as StepHandle;
}

/** The `defineEnvironment` handle a step handle was given, if any. */
export function stepEnvironmentHandle(
  // eslint-disable-next-line local/no-unknown-parameter-type
  step: unknown,
): AnyEnvironmentHandle | undefined {
  if (typeof step !== "function" && typeof step !== "object") return undefined;
  if (step === null) return undefined;
  const handle = (step as { environmentHandle?: unknown }).environmentHandle;
  return isEnvironmentHandle(handle) ? handle : undefined;
}

/** The connectors a step handle mounts, as its `connectors` gave them. */
export function stepMountedConnectors(
  // eslint-disable-next-line local/no-unknown-parameter-type
  step: unknown,
): readonly object[] {
  if (typeof step !== "function" && typeof step !== "object") return [];
  if (step === null) return [];
  const connectors = (step as { mountedConnectors?: unknown })
    .mountedConnectors;
  return Array.isArray(connectors) ? (connectors as object[]) : [];
}

/**
 * The plain, serializable spec behind a step handle: its own enumerable
 * fields, in a new object. Accepts a plain spec too, and copies it.
 */
export function toStepSpec(step: StepDefinitionSpec): StepDefinitionSpec {
  return { ...step };
}
