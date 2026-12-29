/**
 * Shape check for environment handles. Takes a type-only import so it carries
 * no runtime dependency on the rest of the SDK.
 */

import type { AnyEnvironmentHandle } from "./define-environment";

/**
 * An environment handle from `defineEnvironment`. Checks the shape only, like
 * `isStepDefinitionSpec`, so a handle from another copy of the SDK counts.
 */
export function isEnvironmentHandle(
  // eslint-disable-next-line local/no-unknown-parameter-type
  value: unknown,
): value is AnyEnvironmentHandle {
  if (typeof value !== "object" || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj["kind"] === "environment" &&
    typeof obj["name"] === "string" &&
    typeof obj["content"] === "object" &&
    obj["content"] !== null
  );
}
