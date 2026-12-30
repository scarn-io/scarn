/**
 * Handles at run time: callable functions that record a target when called,
 * with the chain-starting methods attached. Step handles from `defineStep` /
 * `defineCodeStep` and `stepRef` are built here, and so are wait handles.
 */
import { TAG } from "../brands";
import { assertNever } from "../assert-never";
import { stepOn } from "../automations/targets";
import { stepHasSideEffects } from "./step-contract";
import type { JsonSchema } from "../json";
import { attachChainMethods } from "./chain";
import { AuthoringError } from "./errors";
import type { NodeDef, RawArgs } from "./model";
import {
  registerNode,
  registerStepSource,
  registerTarget,
  stepSourceOf,
} from "./registry";
import { captureSite } from "./source";

/** What `toPipelineStep` needs from a step definition. */
export type StepSource = {
  key: string;
  inputSchemaJson: JsonSchema | Record<string, unknown> | null;
  resultSchemaJson: JsonSchema | Record<string, unknown> | null;
  errors?: readonly string[];
  /** A code step always has a result schema, so only an agent step without one is a conversation step. */
  kind?: "built_in" | "user_defined" | "code" | "mcp_tool";
  /** The step's `turns.max`; omitted for a default-mode step. */
  maxTurns?: number | null;
  grants?: readonly { action: string }[];
  /** Omitted: the repo default, `readWrite`. */
  repo?: { mode: "readOnly" | "readWrite" | "commit" };
  /** The compiled environment; null or omitted for the repo default. */
  environment?: { kind: "inline" | "named" } | null;
};

function checkArgs(node: NodeDef, args: RawArgs | undefined): void {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- JS callers
  if (args !== undefined && (typeof args !== "object" || args === null)) {
    throw new AuthoringError(
      "PIPELINE_ARGS_NOT_OBJECT",
      `args for "${node.id}" must be an object`,
    );
  }
}

function targetFn(node: NodeDef): (args?: RawArgs) => object {
  return (args?: RawArgs) => {
    checkArgs(node, args);
    const data = { node, args, site: captureSite() };
    const value = { [TAG]: "pipeline_target", to: node.id };
    if (node.kind === "step") {
      Object.defineProperty(value, "on", {
        value: stepOn(data),
        enumerable: false,
      });
    }
    return registerTarget(Object.freeze(value), data);
  };
}

function partialFn(node: NodeDef): (args: RawArgs) => object {
  return (args: RawArgs) => {
    checkArgs(node, args);
    return registerTarget(
      Object.freeze({ [TAG]: "pipeline_partial", to: node.id }),
      { node, args, site: captureSite(), partial: true },
    );
  };
}

/** Makes `handle` a pipeline handle for `node`: chain methods, `.partial`, and `.as` for steps. */
export function makeHandle<T extends object>(handle: T, node: NodeDef): T {
  attachChainMethods(handle, node);
  registerNode(handle, node);
  Object.defineProperty(handle, "partial", {
    value: partialFn(node),
    enumerable: false,
    configurable: true,
  });
  if (node.kind === "step") {
    Object.defineProperty(handle, "as", {
      value: (id: string) => {
        const renamed: NodeDef = { ...node, id, site: captureSite() };
        const source = stepSourceOf(node);
        if (source !== undefined) registerStepSource(renamed, source);
        return stepHandleFor(renamed);
      },
      enumerable: false,
      configurable: true,
    });
  }
  return handle;
}

function stepHandleFor(node: NodeDef): object {
  const handle = targetFn(node);
  if (node.kind === "step") {
    Object.defineProperties(handle, {
      key: { value: node.step, enumerable: true },
      inputSchemaJson: { value: node.inputSchema, enumerable: true },
      resultSchemaJson: { value: node.resultSchema, enumerable: true },
      errors: { value: node.errors, enumerable: true },
    });
  }
  return makeHandle(handle, node);
}

function kindCanConverse(kind: StepSource["kind"]): boolean {
  switch (kind) {
    case undefined:
    case "built_in":
    case "user_defined":
      return true;
    case "code":
    case "mcp_tool":
      return false;
    default:
      return assertNever(kind);
  }
}

/**
 * The call behind a step handle: records a target for `source`'s node. Used
 * by `toStepHandle` so `defineStep` / `defineCodeStep` handles are pipeline steps.
 */
export function stepNode(source: StepSource, local = true): NodeDef {
  return {
    kind: "step",
    id: source.key,
    step: source.key,
    local,
    inputSchema: source.inputSchemaJson ?? null,
    resultSchema: source.resultSchemaJson ?? null,
    conversation:
      local && kindCanConverse(source.kind) && source.resultSchemaJson === null,
    errors: [...(source.errors ?? [])],
    sideEffects: stepHasSideEffects(source),
    turns: local ? source.maxTurns != null : null,
    site: captureSite(),
  };
}

/** A callable step handle for `node`, without the handle's own spec fields. */
export function stepCall(node: NodeDef): (args?: RawArgs) => object {
  return targetFn(node);
}

/** A callable wait or terminal-free handle, with chain methods. */
export function waitHandle(node: NodeDef): object {
  return makeHandle(targetFn(node), node);
}

/** A fresh step handle for a step known only by key. */
export function bareStepHandle(source: StepSource, local: boolean): object {
  return stepHandleFor(stepNode(source, local));
}
