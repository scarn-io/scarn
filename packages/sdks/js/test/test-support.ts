import { expect } from "bun:test";
import { ScarnError } from "../src/errors";
import { AuthoringError } from "../src/pipelines/errors";

/**
 * `NodeDefinitionSpec`'s step-only fields (`advancementPolicyDefinition`,
 * `computedSignalDefinitions`, ...) became optional at the type level when
 * `kind` widened to include `fanOut`/`cohortGate` (issue #167) — every node
 * built by these tests is a real `kind: "step"` node where the field is
 * always present at runtime, so this guard (not a non-null assertion,
 * which this repo's lint config forbids) is purely a type narrowing.
 */
export function requireDefined<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`expected ${label}`);
  return value;
}

/**
 * Runs `run` and returns the `AuthoringError` it throws, failing when it
 * throws nothing or something else. Tests assert the error's `code`.
 */
export function authoringError(run: () => unknown): AuthoringError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ScarnError);
    expect(error).toBeInstanceOf(AuthoringError);
    return error as AuthoringError;
  }
  throw new Error("expected an AuthoringError");
}
