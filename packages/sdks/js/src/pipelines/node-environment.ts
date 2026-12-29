/**
 * A node's environment override (ADR 0039): `.settings({ environment })` on a
 * step node. A pipeline may run a step in another named environment, with
 * its own bindings in place of the step's, whether the step's own is named,
 * inline or the repo default. Compiles to the document's `{ name, inputs? }`.
 */
import type { NodeEnvironment } from "../contracts/pipeline-document";
import type { BoundEnvironment } from "../environments/define-environment";
import {
  compileEnvironment,
  type NamedStepEnvironment,
} from "../steps/runtime";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import { AuthoringError } from "./errors";
import type { NodeDef } from "./model";

/** What `.settings({ environment })` accepts: a name, a usable handle, or a bound one. */
export type NodeEnvironmentInput = NamedStepEnvironment | BoundEnvironment;

/**
 * Checks an override against `node` and compiles it. Throws an
 * `AuthoringError` naming the node and the step when the override isn't a
 * named environment, a required input is unbound, or a binding reads a field
 * the step's input doesn't have.
 */
export function compileNodeEnvironment(
  node: NodeDef,
  environment: NodeEnvironmentInput,
): NodeEnvironment {
  if (node.kind !== "step") {
    throw new AuthoringError(
      "PIPELINE_ENVIRONMENT_UNSUPPORTED",
      `"${node.id}" sets environment, but only a step node runs in one.`,
    );
  }
  if (typeof environment !== "string" && !isEnvironmentHandle(environment)) {
    throw new AuthoringError(
      "PIPELINE_ENVIRONMENT_INLINE",
      `"${node.id}" sets environment to an inline environment. A pipeline can only choose a named environment: its name, or its defineEnvironment handle.`,
    );
  }
  let compiled;
  try {
    compiled = compileEnvironment(environment, {
      stepKey: node.step,
      inputSchemaJson:
        typeof node.inputSchema === "object" ? node.inputSchema : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AuthoringError(
      error instanceof AuthoringError
        ? error.code
        : "PIPELINE_ENVIRONMENT_INVALID",
      `"${node.id}" sets environment: ${message}`,
    );
  }
  if (compiled?.kind !== "named") {
    throw new AuthoringError(
      "PIPELINE_ENVIRONMENT_INLINE",
      `"${node.id}" sets environment to an inline environment. A pipeline can only choose a named environment.`,
    );
  }
  return {
    name: compiled.name,
    ...(compiled.inputs === undefined ? {} : { inputs: compiled.inputs }),
  };
}
