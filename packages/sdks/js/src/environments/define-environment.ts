/**
 * `defineEnvironment`: a named environment written in TypeScript next to the
 * steps that use it. It compiles to the environment content the server stores
 * (`PUT /projects/:projectId/environments/:name`), and steps take the handle
 * in place of the name. An environment may declare string `inputs`, which a
 * step binds with `handle.with(...)` (ADR 0039).
 */
import type { z } from "zod";
import { containsInputToken } from "../env-vars";
import type { EnvironmentContent as GeneratedEnvironmentContent } from "../generated/types.gen";
import {
  environmentInputNames,
  environmentInputTokens,
  requiredEnvironmentInputNames,
  templateTokenPaths,
} from "./environment-input-names";
import { normalizeEnv, type EnvRecord } from "../steps/env";
import {
  createPromptInputProxy,
  promptTokenPathOf,
  type PromptInputProxy,
} from "../steps/prompt-template";
import {
  assertNoEnvironmentConnectors,
  assertNoSetupVarsOnHost,
  type RuntimeSpec,
} from "../steps/runtime";
import {
  assertStringInputs,
  createEnvironmentInputsProxy,
  type EnvironmentInputsProxy,
  type EnvironmentInputsSchema,
} from "./environment-inputs";
import { AuthoringError } from "../pipelines/errors";
import { brand, withHidden } from "../typed-values";

type DefineEnvironmentBase = {
  /** The name steps use to refer to it: `[a-z0-9][a-z0-9-]*`. */
  name: string;
  description?: string;
  /** Defaults to the repository's runtime. */
  runtime?: RuntimeSpec;
  /**
   * @deprecated Removed: mount the connector in each step's `connectors`
   * (`import { datadog } from "@scarn/sdk/connectors"`) or connect it to the
   * project.
   */
  connectors?: never;
};

export type DefineEnvironmentInput<TEnv extends EnvRecord = EnvRecord> =
  DefineEnvironmentBase & {
    /**
     * A record only: an environment is shared by steps with different
     * inputs, so it has no `{{input.…}}` tokens. Declare `inputs` for values
     * a step supplies.
     */
    vars?: TEnv;
  };

/** `defineEnvironment`'s config when the environment declares `inputs`. */
export type DefineEnvironmentWithInputs<
  TEnv extends EnvRecord,
  TInputs extends EnvironmentInputsSchema,
> = DefineEnvironmentBase & {
  /**
   * Values each step supplies with `handle.with(...)`: a `z.object` of
   * non-secret, string-like fields (`z.string()`, `z.url()`, `z.enum([...])`,
   * string literals; `.optional()`, `.default()` and `.describe()` allowed).
   */
  inputs: TInputs;
  /**
   * A record, or a function of `{ inputs }` whose fields read as
   * `{{inputs.NAME}}` tokens the worker renders with the step's bindings.
   */
  vars?:
    TEnv | ((context: { inputs: EnvironmentInputsProxy<TInputs> }) => TEnv);
};

/**
 * A named environment's compiled content: what push uploads. The server
 * checks its format at push.
 */
export type EnvironmentContent = GeneratedEnvironmentContent;

/**
 * A reference to the step's input inside `handle.with(({ input }) => …)`:
 * reads as its `{{input.…}}` token. Without a type argument every field is
 * allowed (and may read as `undefined` under `noUncheckedIndexedAccess`);
 * `handle.with<StepInput>(…)` types it from the step's input. Field names
 * are checked against the step's input schema when the step is defined.
 */
export type StepInputReference<TStepInput = Record<string, string>> =
  PromptInputProxy<TStepInput>;

/**
 * Values for `handle.with(...)`'s function form: literals or step input
 * references. A reference read through an index signature types as possibly
 * `undefined`; at run time it is always a token, and a required input left
 * unbound still throws.
 */
export type EnvironmentBindingTemplates<
  TInputs extends EnvironmentInputsSchema,
> = {
  [K in keyof z.input<TInputs>]:
    z.input<TInputs>[K] | PromptInputProxy<unknown> | undefined;
};

/** True when every input is optional or has a default, so no binding is needed. */
type InputsOptional<TInputs extends EnvironmentInputsSchema | undefined> =
  TInputs extends EnvironmentInputsSchema
    ? Record<never, never> extends z.input<TInputs>
      ? true
      : false
    : true;

/**
 * The fields every environment handle has, bound or not. `__env` and
 * `__inputsSatisfied` are phantom fields: they exist only in the type, so a
 * step's prompt `env` can be typed from the environment's `vars`, and a step
 * rejects a handle whose required inputs aren't bound.
 */
export type EnvironmentHandleBase<
  TEnv extends EnvRecord = EnvRecord,
  TSatisfied extends boolean = boolean,
> = {
  readonly kind: "environment";
  readonly name: string;
  readonly content: EnvironmentContent;
  readonly __env: TEnv;
  readonly __inputsSatisfied: TSatisfied;
};

/** An environment with its inputs bound, from `handle.with(...)`. */
export type BoundEnvironment<TEnv extends EnvRecord = EnvRecord> =
  EnvironmentHandleBase<TEnv, true> & {
    /** Each bound input: a literal or an `{{input.…}}` template. */
    readonly bindings: Readonly<Record<string, string>>;
  };

/**
 * What `defineEnvironment` returns. A step can use it in place of the
 * environment's name, directly when every input is optional or defaulted,
 * or bound with `with(...)`.
 */
export type EnvironmentHandle<
  TEnv extends EnvRecord = EnvRecord,
  TInputs extends EnvironmentInputsSchema | undefined = undefined,
> = EnvironmentHandleBase<TEnv, InputsOptional<TInputs>> & {
  /**
   * Binds the environment's inputs for a step. Values are literals, parsed
   * with the `inputs` schema now, or (in the function form) references to
   * the step's input that the worker renders per run.
   */
  with<TStepInput = Record<string, string>>(
    values: TInputs extends EnvironmentInputsSchema
      ? | z.input<TInputs>
        | ((context: {
            input: StepInputReference<TStepInput>;
          }) => EnvironmentBindingTemplates<TInputs>)
      : Record<never, never>,
  ): BoundEnvironment<TEnv>;
};

/** Any `defineEnvironment` handle, bound or not. */
export type AnyEnvironmentHandle = EnvironmentHandleBase;

/** A handle a step may use as it is: no required input left unbound. */
export type UsableEnvironmentHandle<TEnv extends EnvRecord = EnvRecord> =
  EnvironmentHandleBase<TEnv, true>;

function formatIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.map(String).join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}

/** Throws when a var uses an `{{inputs.NAME}}` the environment doesn't declare. */
function assertDeclaredInputTokens(
  owner: string,
  vars: EnvironmentContent["vars"],
  inputNames: readonly string[],
): void {
  for (const entry of vars ?? []) {
    const template =
      entry.source === "value"
        ? entry.value
        : entry.source === "inherit"
          ? entry.default
          : undefined;
    const input = environmentInputTokens(template ?? "").find(
      (name) => !inputNames.includes(name),
    );
    if (input !== undefined) {
      throw new AuthoringError(
        "ENVIRONMENT_INPUT_UNKNOWN",
        `${owner}: vars: env "${entry.name}": {{inputs.${input}}} names no input; declared inputs: ${inputNames.length > 0 ? inputNames.join(", ") : "none"}`,
      );
    }
  }
}

function compileContent(
  owner: string,
  config:
    | DefineEnvironmentInput
    | DefineEnvironmentWithInputs<EnvRecord, EnvironmentInputsSchema>,
): EnvironmentContent {
  const inputs = "inputs" in config ? config.inputs : undefined;
  if (typeof config.vars === "function" && inputs === undefined) {
    throw new AuthoringError(
      "ENVIRONMENT_VARS_INVALID",
      `${owner}: vars must be a record; the function form receives { inputs }, so declare inputs first.`,
    );
  }
  const inputsSchemaJson =
    inputs === undefined ? undefined : assertStringInputs(inputs, owner);
  const record =
    typeof config.vars === "function"
      ? config.vars({ inputs: createEnvironmentInputsProxy() })
      : config.vars;
  const vars = normalizeEnv(record);
  const tokenVar = (vars ?? []).find((entry) =>
    [
      entry.source === "value" ? entry.value : undefined,
      entry.source === "inherit" ? entry.default : undefined,
    ].some((value) => value !== undefined && containsInputToken(value)),
  );
  if (tokenVar !== undefined) {
    throw new AuthoringError(
      "ENVIRONMENT_INPUT_TOKEN_UNSUPPORTED",
      `${owner} env "${tokenVar.name}": an environment is shared across steps with different inputs, so it cannot use {{input.…}} tokens. Declare inputs and use {{inputs.…}}, or put input-dependent vars on the step's inline environment.`,
    );
  }
  assertNoSetupVarsOnHost(vars, config.runtime, owner);
  assertDeclaredInputTokens(
    owner,
    vars ?? undefined,
    environmentInputNames(inputsSchemaJson),
  );
  return {
    ...(config.description === undefined
      ? {}
      : { description: config.description }),
    ...(config.runtime === undefined ? {} : { runtime: config.runtime }),
    ...(vars === null ? {} : { vars }),
    ...(inputsSchemaJson === undefined ? {} : { inputsSchemaJson }),
  };
}

/**
 * Checks bindings against the environment's `inputs` and returns them as
 * strings: no unknown key, every required input bound, and every literal
 * parsed by its field's schema. Templates (`{{input.…}}`) are checked
 * against the step's input when the step is defined, and their rendered
 * values by the worker.
 */
function compileBindings(
  owner: string,
  inputs: EnvironmentInputsSchema | undefined,
  values: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const shape: Readonly<Record<string, z.ZodType>> = inputs?.shape ?? {};
  const unknown = Object.keys(values).filter(
    (key) => !Object.hasOwn(shape, key),
  );
  if (unknown.length > 0) {
    throw new AuthoringError(
      "ENVIRONMENT_INPUT_UNKNOWN",
      `${owner}.with(): unknown input${unknown.length > 1 ? "s" : ""} ${unknown.map((key) => `"${key}"`).join(", ")}; declared inputs: ${Object.keys(shape).join(", ") || "none"}.`,
    );
  }
  const bindings: Record<string, string> = {};
  for (const [name, field] of Object.entries(shape)) {
    const raw = values[name];
    if (raw === undefined) {
      const parsed = field.safeParse(undefined);
      if (!parsed.success) {
        throw new AuthoringError(
          "ENVIRONMENT_INPUT_UNBOUND",
          `${owner}.with(): input "${name}" is required and not bound.`,
        );
      }
      continue;
    }
    const tokenPath = promptTokenPathOf(raw);
    if (typeof raw !== "string" && tokenPath === undefined) {
      throw new AuthoringError(
        "ENVIRONMENT_INPUT_INVALID",
        `${owner}.with(): input "${name}" must be a string, got ${typeof raw}.`,
      );
    }
    const value =
      tokenPath === undefined ? (raw as string) : `{{${tokenPath.join(".")}}}`;
    const foreign = templateTokenPaths(value).find(
      (path) => !path.startsWith("input.") && path !== "input",
    );
    if (foreign !== undefined) {
      throw new AuthoringError(
        "ENVIRONMENT_INPUT_TOKEN_UNSUPPORTED",
        `${owner}.with(): input "${name}" uses {{${foreign}}}; a binding may only use {{input.…}} tokens from the step's input.`,
      );
    }
    if (!containsInputToken(value)) {
      const parsed = field.safeParse(value);
      if (!parsed.success) {
        throw new AuthoringError(
          "ENVIRONMENT_INPUT_INVALID",
          `${owner}.with(): input "${name}" ${JSON.stringify(value)} is invalid: ${formatIssues(parsed.error.issues)}.`,
        );
      }
    }
    bindings[name] = value;
  }
  return bindings;
}

/**
 * The input names an environment requires that `bindings` leaves unbound:
 * required in its stored inputs schema and not bound. Empty for a handle
 * without inputs.
 */
export function unboundRequiredEnvironmentInputs(
  content: EnvironmentContent,
  bindings: Readonly<Record<string, string>> = {},
): string[] {
  return requiredEnvironmentInputNames(content.inputsSchemaJson).filter(
    (name) => !Object.hasOwn(bindings, name),
  );
}

/** A bound environment's bindings; `undefined` for a plain handle. */
export function environmentBindingsOf(
  handle: AnyEnvironmentHandle,
): Readonly<Record<string, string>> | undefined {
  return (handle as Partial<BoundEnvironment>).bindings;
}

/**
 * Defines a named environment whose `inputs` each step binds with
 * `handle.with(...)`. Returns a handle a step takes as its `environment`;
 * push uploads the environment with the steps that use it. Runs the
 * authoring checks inline environments run (no static secrets, no setup
 * vars on host, no connectors), checks the inputs are non-secret strings,
 * and that `vars` only uses declared ones. The name and content format are
 * checked by the server at push.
 *
 * @example
 * ```ts
 * import { defineEnvironment, defineStep, Env, Runtime, z } from "@scarn/sdk";
 *
 * const staging = defineEnvironment({
 *   name: "staging",
 *   runtime: Runtime.devcontainer(),
 *   inputs: z.object({ region: z.enum(["us", "eu"]) }),
 *   vars: ({ inputs }) => ({
 *     BASE_URL: `https://${inputs.region}.staging.example.com`,
 *     API_TOKEN: Env.inherit({ secret: true }),
 *   }),
 * });
 *
 * export const smoke = defineStep({
 *   key: "smoke",
 *   name: "Smoke test",
 *   environment: staging.with({ region: "eu" }),
 *   agentPrompt: ({ env }) => `Smoke-test ${env.BASE_URL}.`,
 * });
 * ```
 *
 * @throws {AuthoringError} On the first problem: `ENVIRONMENT_INPUT_INVALID`
 * (an input that isn't a non-secret string, or a bad literal in `with`),
 * `ENVIRONMENT_INPUT_UNKNOWN` (`{{inputs.X}}` or a `with` key naming no
 * input), `ENVIRONMENT_INPUT_UNBOUND` (`with` leaves a required input
 * unbound), `ENVIRONMENT_INPUT_TOKEN_UNSUPPORTED` (an `{{input.…}}` token in
 * `vars`, or a non-`input` token in a binding),
 * `ENVIRONMENT_SETUP_VAR_UNSUPPORTED`, `ENVIRONMENT_BRANCH_UNSUPPORTED`,
 * `ENVIRONMENT_CONNECTORS_REMOVED`, and `ENV_SECRET_STATIC` /
 * `ENV_HEADER_ONLY` for a misused `Env` entry. `with(...)` throws the
 * binding codes when it is called.
 */
export function defineEnvironment<
  const TEnv extends EnvRecord = Record<never, never>,
  const TInputs extends EnvironmentInputsSchema = EnvironmentInputsSchema,
>(
  config: DefineEnvironmentWithInputs<TEnv, TInputs>,
): EnvironmentHandle<TEnv, TInputs>;
/**
 * Defines a named environment: a runtime and variables shared by the steps
 * that use it. Returns a handle a step takes as its `environment` in place
 * of the name; push uploads the environment with the steps that use it.
 * Runs the authoring checks inline environments run (no static secrets, no
 * setup vars on host, no connectors). The name and content format are
 * checked by the server at push.
 *
 * @example
 * ```ts
 * import { defineEnvironment, defineStep, Env, Runtime } from "@scarn/sdk";
 *
 * export const web = defineEnvironment({
 *   name: "web",
 *   runtime: Runtime.devcontainer({ config: ".devcontainer/web/devcontainer.json" }),
 *   vars: { BASE_URL: Env.inherit({ default: "http://localhost:3000" }) },
 * });
 *
 * export const repro = defineStep({
 *   key: "repro",
 *   name: "Reproduce",
 *   environment: web,
 *   agentPrompt: ({ env }) => `Open ${env.BASE_URL} and reproduce the bug.`,
 * });
 * ```
 *
 * @throws {AuthoringError} On the first problem:
 * `ENVIRONMENT_VARS_INVALID` (a `vars` function without `inputs`),
 * `ENVIRONMENT_INPUT_TOKEN_UNSUPPORTED` (an `{{input.…}}` token in `vars`),
 * `ENVIRONMENT_INPUT_UNKNOWN` (an `{{inputs.X}}` token: there are no
 * inputs), `ENVIRONMENT_SETUP_VAR_UNSUPPORTED` (setup vars on
 * `Runtime.host()`), `ENVIRONMENT_BRANCH_UNSUPPORTED`,
 * `ENVIRONMENT_CONNECTORS_REMOVED`, and `ENV_SECRET_STATIC` /
 * `ENV_HEADER_ONLY` for a misused `Env` entry.
 */
export function defineEnvironment<
  const TEnv extends EnvRecord = Record<never, never>,
>(config: DefineEnvironmentInput<TEnv>): EnvironmentHandle<TEnv>;
export function defineEnvironment(
  config:
    | DefineEnvironmentInput
    | DefineEnvironmentWithInputs<EnvRecord, EnvironmentInputsSchema>,
): EnvironmentHandle<EnvRecord, EnvironmentInputsSchema | undefined> {
  const owner = `Environment "${config.name}"`;
  if ("branch" in config) {
    throw new AuthoringError(
      "ENVIRONMENT_BRANCH_UNSUPPORTED",
      `${owner}: environments have no branch; use the step's repo baseBranch.`,
    );
  }
  assertNoEnvironmentConnectors(config, `${owner}:`);
  let content: EnvironmentContent;
  try {
    content = compileContent(owner, config);
  } catch (error) {
    if (error instanceof AuthoringError && !error.message.startsWith(owner)) {
      throw new AuthoringError(
        error.code,
        `${owner}: ${error.message}`,
        error.site,
      );
    }
    if (error instanceof Error && !error.message.startsWith(owner)) {
      throw new Error(`${owner}: ${error.message}`, { cause: error });
    }
    throw error;
  }
  const inputs = "inputs" in config ? config.inputs : undefined;
  const bind = (
    values:
      | Readonly<Record<string, unknown>>
      | ((context: {
          input: StepInputReference;
        }) => Readonly<Record<string, unknown>>),
  ) => {
    const record =
      typeof values === "function"
        ? values({
            input: createPromptInputProxy<Record<string, string>>(["input"]),
          })
        : values;
    return brand<BoundEnvironment>(
      Object.freeze({
        kind: "environment" as const,
        name: config.name,
        content,
        bindings: Object.freeze(compileBindings(owner, inputs, record)),
      }),
    );
  };
  return brand<
    EnvironmentHandle<EnvRecord, EnvironmentInputsSchema | undefined>
  >(
    Object.freeze(
      withHidden(
        { kind: "environment" as const, name: config.name, content },
        { with: bind },
      ),
    ),
  );
}
