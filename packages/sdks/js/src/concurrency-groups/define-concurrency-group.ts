/**
 * `defineConcurrencyGroup`: a named concurrency group written in TypeScript
 * next to the steps that share it. It compiles to the definition the server
 * stores (`PUT /projects/:projectId/concurrency-groups/:key`), and steps and
 * schedules take the handle in place of the key.
 */
import type { PutApiProjectsByProjectIdConcurrencyGroupsByKeyData } from "../generated/types.gen";

/** A named group's compiled definition: what push uploads. */
export type ConcurrencyGroupContent =
  PutApiProjectsByProjectIdConcurrencyGroupsByKeyData["body"];

/** What a named group's instance is keyed by. */
export type ConcurrencyGroupPer = NonNullable<ConcurrencyGroupContent["per"]>;

export type DefineConcurrencyGroupInput = {
  /** The key steps and schedules use to refer to it: `[a-z0-9][a-z0-9-]*`. */
  key: string;
  /**
   * `"workItem"` (the default): one group instance per work item, and a Task
   * with no work item doesn't join it. `"project"`: one for the whole project.
   */
  per?: ConcurrencyGroupPer;
  /** Live Tasks the group admits at once: an integer of at least 1. */
  max: number;
  /** Tasks that may wait for a place: a non-negative integer. */
  waiting: number;
  description?: string;
};

/** What `defineConcurrencyGroup` returns. Steps and schedules take it in place of the key. */
export type ConcurrencyGroupHandle = {
  readonly kind: "concurrency-group";
  readonly key: string;
  readonly content: ConcurrencyGroupContent;
};

/**
 * Defines a named concurrency group. The server checks the key and the
 * limits when push validates the project's definitions.
 */
export function defineConcurrencyGroup(
  config: DefineConcurrencyGroupInput,
): ConcurrencyGroupHandle {
  return Object.freeze({
    kind: "concurrency-group",
    key: config.key,
    content: Object.freeze({
      per: config.per ?? "workItem",
      max: config.max,
      waiting: config.waiting,
      ...(config.description === undefined
        ? {}
        : { description: config.description }),
    }),
  });
}

/**
 * A handle from `defineConcurrencyGroup`. Checks the shape only, so a handle
 * from another copy of the SDK counts.
 */
export function isConcurrencyGroupHandle(
  // eslint-disable-next-line local/no-unknown-parameter-type
  value: unknown,
): value is ConcurrencyGroupHandle {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj["kind"] === "concurrency-group" &&
    typeof obj["key"] === "string" &&
    typeof obj["content"] === "object" &&
    obj["content"] !== null
  );
}

/** The property a step handle or automation keeps its group handles in. */
export const CONCURRENCY_GROUP_HANDLES = "concurrencyGroupHandles";

/**
 * Attaches `handles` to `target` as its non-enumerable
 * `concurrencyGroupHandles`, so push can find the groups it reaches.
 */
export function attachConcurrencyGroupHandles<T extends object>(
  target: T,
  handles: readonly ConcurrencyGroupHandle[],
): T {
  if (handles.length === 0) return target;
  Object.defineProperty(target, CONCURRENCY_GROUP_HANDLES, {
    value: Object.freeze([...handles]),
    enumerable: false,
  });
  return target;
}

/** The group handles a step handle or automation was given, if any. */
export function reachedConcurrencyGroupHandles(
  // eslint-disable-next-line local/no-unknown-parameter-type
  value: unknown,
): ConcurrencyGroupHandle[] {
  if (typeof value !== "function" && typeof value !== "object") return [];
  if (value === null) return [];
  const handles = (value as { [CONCURRENCY_GROUP_HANDLES]?: unknown })[
    CONCURRENCY_GROUP_HANDLES
  ];
  return Array.isArray(handles) ? handles.filter(isConcurrencyGroupHandle) : [];
}
