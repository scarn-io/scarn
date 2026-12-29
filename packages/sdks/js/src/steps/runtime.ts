import type { EnvVarsInput } from "../env-vars";
import {
  ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE,
  environmentNameSchema,
} from "../environment";
import { devcontainerConfigPathSchema } from "../devcontainer-config-path";
import { ociImageRefSchema } from "../oci-image-ref";
import {
  MANAGED_RUNTIME_IDS,
  type ManagedRuntimeId,
} from "../managed-runtimes";
import { normalizeEnv, type EnvFn, type EnvRecord } from "./env";
import type { CompileRepoContext } from "./repo";
import {
  environmentBindingsOf,
  unboundRequiredEnvironmentInputs,
  type AnyEnvironmentHandle,
  type UsableEnvironmentHandle,
} from "../environments/define-environment";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import { templateTokenPaths } from "../environment-inputs-schema";
import { AuthoringError } from "../pipelines/errors";

/**
 * Authoring helpers for a step's `environment` option, and the definition-time
 * compilation that turns it into a named or inline environment reference.
 */

/** Where a step runs. Build one with `Runtime.devcontainer()`, `Runtime.host()`, `Runtime.image(ref)` or `Runtime.managed.<id>()`. */
export type DevcontainerRuntimeSpec = {
  readonly kind: "devcontainer";
  readonly config?: string;
};

export type HostRuntimeSpec = { readonly kind: "host" };

/**
 * A worker-supplied container (image and config owned by the worker). Build one
 * with `Runtime.managed.<id>()`. Works with `defineCodeStep` and `defineStep`.
 */
export type ManagedRuntimeSpec<
  TId extends ManagedRuntimeId = ManagedRuntimeId,
> = {
  readonly kind: "managed";
  readonly id: TId;
};

/**
 * A container started from a prebuilt OCI image, e.g. `ghcr.io/acme/ci:1`.
 * Build one with `Runtime.image(ref)`. Not supported for `defineCodeStep`.
 */
export type ImageRuntimeSpec = {
  readonly kind: "image";
  readonly ref: string;
};

export type RuntimeSpec =
  | DevcontainerRuntimeSpec
  | HostRuntimeSpec
  | ManagedRuntimeSpec
  | ImageRuntimeSpec;

/**
 * A named environment, by name or by `defineEnvironment` handle, or an inline
 * runtime and vars.
 *
 * For inline environments, declare `vars` before `agentPrompt` so `TEnv` is
 * inferred into the prompt's `env`: only declared, non-secret keys. A handle
 * types the prompt's `env` from its own `vars` the same way.
 */
export type StepEnvironment<TInput, TEnv extends EnvRecord = EnvRecord> =
  string | UsableEnvironmentHandle<TEnv> | InlineStepEnvironment<TInput, TEnv>;

/**
 * A named environment: its name, or its `defineEnvironment` handle. A handle
 * whose environment has required inputs must be bound with `handle.with(...)`.
 */
export type NamedStepEnvironment = string | UsableEnvironmentHandle;

export type InlineStepEnvironment<
  TInput,
  TEnv extends EnvRecord = EnvRecord,
> = {
  /** Defaults to the repository's runtime. */
  runtime?: RuntimeSpec;
  vars?: EnvFn<TInput, TEnv> | TEnv;
  /**
   * @deprecated Removed: mount the connector in the step's `connectors`
   * (`import { datadog } from "@scarn/sdk/connectors"`) or connect it to the
   * project.
   */
  connectors?: never;
};

/**
 * `defineCodeStep`'s environment: `StepEnvironment`'s workspace variant. A code step
 * currently requires a devcontainer or managed runtime.
 */
export type CodeStepEnvironment<TInput, TEnv extends EnvRecord = EnvRecord> =
  NamedStepEnvironment | InlineCodeStepEnvironment<TInput, TEnv>;

/** `defineCodeStep`'s inline environment. */
export type InlineCodeStepEnvironment<
  TInput,
  TEnv extends EnvRecord = EnvRecord,
> = {
  /**
   * Defaults to `Runtime.managed.bun1()`. `Runtime.devcontainer()` opts into the
   * project's own container. `Runtime.host()` and `Runtime.image()` are not
   * supported.
   */
  runtime?: DevcontainerRuntimeSpec | ManagedRuntimeSpec;
  vars?: EnvFn<TInput, TEnv> | TEnv;
};

export type DevcontainerRuntimeOpts = {
  /**
   * Full repo-relative path to the devcontainer config, e.g.
   * `.devcontainer/frontend/devcontainer.json`. The basename must be
   * `devcontainer.json` or `.devcontainer.json`. There is no fallback: if the
   * file is missing on the step's base branch, the step fails.
   */
  readonly config?: string;
};

export type ManagedRuntimeFactories = {
  readonly [K in ManagedRuntimeId]: () => ManagedRuntimeSpec<K>;
};

const managedRuntimeFactories = Object.fromEntries(
  MANAGED_RUNTIME_IDS.map((id) => [id, () => ({ kind: "managed", id })]),
) as ManagedRuntimeFactories;

export const Runtime = {
  /**
   * Worker-supplied containers, one factory per identifier, for example
   * `Runtime.managed.bun1()`. The worker owns the image and clones the repo
   * into it; the repo holds nothing. For a `defineCodeStep` it also installs the
   * pipeline-builder dependencies. An unknown identifier is a type error.
   */
  managed: managedRuntimeFactories,

  /**
   * Runs the step in the repository's devcontainer. Without `config` the worker
   * searches for `.devcontainer/devcontainer.json`, then `devcontainer.json`.
   * Throws when `config` breaks the path rules.
   */
  devcontainer(opts?: DevcontainerRuntimeOpts): DevcontainerRuntimeSpec {
    if (opts?.config === undefined) return { kind: "devcontainer" };
    const parsed = devcontainerConfigPathSchema.safeParse(opts.config);
    if (!parsed.success) {
      throw new AuthoringError(
        "ENVIRONMENT_RUNTIME_INVALID",
        `Runtime.devcontainer config "${opts.config}": ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
      );
    }
    return { kind: "devcontainer", config: parsed.data };
  },

  /**
   * Runs the step on the worker host, without a container. Takes no
   * options, so a config path cannot be combined with it. Not supported for
   * `defineCodeStep`, which needs a container.
   */
  host(): HostRuntimeSpec {
    return { kind: "host" };
  },

  /**
   * Runs the step in a container started from a prebuilt OCI image, e.g.
   * `Runtime.image("ghcr.io/acme/ci:1")`. The worker pulls the image; whether
   * it exists is checked at run time. Throws when `ref` is not an OCI image
   * reference. Not supported for `defineCodeStep`.
   */
  image(ref: string): ImageRuntimeSpec {
    const parsed = ociImageRefSchema.safeParse(ref);
    if (!parsed.success) {
      throw new AuthoringError(
        "ENVIRONMENT_RUNTIME_INVALID",
        `Runtime.image "${ref}": ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
      );
    }
    return { kind: "image", ref: parsed.data };
  },
} as const;

export type CompiledInlineEnvironment = {
  kind: "inline";
  runtime?: RuntimeSpec;
  envJson: EnvVarsInput | null;
};

/**
 * A named environment reference. `inputs` are the step's bindings, each a
 * literal or an `{{input.…}}` template; unbound inputs take the defaults in
 * the environment's stored inputs schema.
 */
export type CompiledNamedEnvironment = {
  kind: "named";
  name: string;
  inputs?: Record<string, string>;
};

export type CompiledEnvironment =
  CompiledInlineEnvironment | CompiledNamedEnvironment | null;

export type CompileEnvironmentContext = CompileRepoContext & {
  /**
   * The step's input as JSON Schema. When it declares `properties`, every
   * `{{input.NAME}}` in an environment binding must name one of them.
   */
  readonly inputSchemaJson?: Readonly<Record<string, unknown>> | null;
  /**
   * Used when the environment declares no `runtime`. `defineCodeStep` passes the
   * default managed runtime; an MCP tool step passes one based on its
   * server's transport.
   */
  readonly defaultRuntime?: ManagedRuntimeSpec | DevcontainerRuntimeSpec;
};

/**
 * A host step has no container, so nothing runs `devcontainer up`. `owner`
 * prefixes the error, e.g. `Step "fix-bug"` or `Environment "frontend"`.
 */
export function assertNoSetupVarsOnHost(
  envJson: EnvVarsInput | null,
  runtime: RuntimeSpec | undefined,
  owner: string | undefined,
): void {
  if (runtime?.kind !== "host") return;
  const setupVar = (envJson ?? []).find(
    (entry) => (entry.applies ?? "agent") !== "agent",
  );
  if (!setupVar) return;
  throw new AuthoringError(
    "ENVIRONMENT_SETUP_VAR_UNSUPPORTED",
    `${owner ? `${owner} ` : ""}env "${setupVar.name}": applies "${String(setupVar.applies)}" needs a container to set up, but Runtime.host() has none. Use applies "agent" or Runtime.devcontainer().`,
  );
}

/**
 * Environments no longer turn connectors on; an authored `connectors` field
 * (from code written before the removal) throws naming the replacement.
 * `owner` prefixes the error.
 */
export function assertNoEnvironmentConnectors(
  environment: object | undefined,
  owner: string | undefined,
): void {
  if (environment === undefined || !("connectors" in environment)) return;
  throw new AuthoringError(
    "ENVIRONMENT_CONNECTORS_REMOVED",
    `${owner ? `${owner} ` : ""}${ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE}.`,
  );
}

function stepOwner(stepKey: string | undefined): string | undefined {
  return stepKey === undefined ? undefined : `Step "${stepKey}"`;
}

/**
 * The vars a step's environment declares, as definition time knows them: a
 * handle's content vars, or the compiled inline vars (none when the step has
 * no environment). `undefined` for an environment named by string, which the
 * server checks at publish.
 */
export function knownEnvironmentVars<TInput, TEnv extends EnvRecord>(
  environment:
    StepEnvironment<TInput, TEnv> | CodeStepEnvironment<TInput> | undefined,
  compiled: CompiledEnvironment,
): EnvVarsInput | undefined {
  if (isEnvironmentHandle(environment)) return environment.content.vars ?? [];
  if (compiled?.kind === "named") return undefined;
  return compiled?.envJson ?? [];
}

/** The first-level field names a step input JSON Schema declares, when it declares any. */
function declaredInputFields(
  schema: Readonly<Record<string, unknown>> | null | undefined,
): string[] | undefined {
  const properties = schema?.["properties"];
  return typeof properties === "object" && properties !== null
    ? Object.keys(properties)
    : undefined;
}

function compileEnvironmentHandle(
  handle: AnyEnvironmentHandle,
  ctx: CompileEnvironmentContext,
): CompiledNamedEnvironment {
  const owner = `${stepOwner(ctx.stepKey) ?? "Step"} environment "${handle.name}"`;
  const bindings = environmentBindingsOf(handle);
  const unbound = unboundRequiredEnvironmentInputs(handle.content, bindings);
  if (unbound.length > 0) {
    throw new AuthoringError(
      "ENVIRONMENT_INPUT_UNBOUND",
      `${owner}: input${unbound.length > 1 ? "s" : ""} ${unbound.map((name) => `"${name}"`).join(", ")} ${unbound.length > 1 ? "are" : "is"} required; bind ${unbound.length > 1 ? "them" : "it"} with ${handle.name}.with({ … }).`,
    );
  }
  if (bindings === undefined) return { kind: "named", name: handle.name };
  const fields = declaredInputFields(ctx.inputSchemaJson);
  if (fields !== undefined) {
    for (const [name, value] of Object.entries(bindings)) {
      const missing = templateTokenPaths(value)
        .map((path) => path.split(".")[1])
        .find((field) => field !== undefined && !fields.includes(field));
      if (missing !== undefined) {
        throw new AuthoringError(
          "ENVIRONMENT_INPUT_FIELD_UNKNOWN",
          `${owner}: input "${name}" uses {{input.${missing}}}, but the step's input has no field "${missing}"; fields: ${fields.join(", ") || "none"}.`,
        );
      }
    }
  }
  return {
    kind: "named",
    name: handle.name,
    ...(Object.keys(bindings).length > 0 ? { inputs: { ...bindings } } : {}),
  };
}

/**
 * Turns the authored `environment` into a reference. Named environments are
 * resolved by the worker; inline environments run `vars` once and reject static
 * secrets and setup variables on the host runtime.
 */
export function compileEnvironment<TInput, TEnv extends EnvRecord>(
  environment:
    | InlineStepEnvironment<TInput, TEnv>
    | Exclude<CodeStepEnvironment<TInput>, string | AnyEnvironmentHandle>
    | undefined,
  ctx?: CompileEnvironmentContext,
): CompiledInlineEnvironment | null;
export function compileEnvironment<TInput, TEnv extends EnvRecord>(
  environment:
    StepEnvironment<TInput, TEnv> | CodeStepEnvironment<TInput> | undefined,
  ctx?: CompileEnvironmentContext,
): CompiledEnvironment;
export function compileEnvironment<TInput, TEnv extends EnvRecord>(
  environment:
    StepEnvironment<TInput, TEnv> | CodeStepEnvironment<TInput> | undefined,
  ctx: CompileEnvironmentContext = {},
): CompiledEnvironment {
  if (typeof environment === "string") {
    return { kind: "named", name: environmentNameSchema.parse(environment) };
  }
  if (isEnvironmentHandle(environment)) {
    return compileEnvironmentHandle(environment, ctx);
  }
  if (environment === undefined && ctx.defaultRuntime === undefined)
    return null;
  if (environment !== undefined && "branch" in environment) {
    throw new AuthoringError(
      "ENVIRONMENT_BRANCH_UNSUPPORTED",
      `${stepOwner(ctx.stepKey) ?? "Inline environment"}: environments have no branch; use the step's repo baseBranch.`,
    );
  }
  const runtime: RuntimeSpec | undefined =
    environment?.runtime ?? ctx.defaultRuntime;
  const envJson = normalizeEnv(environment?.vars);
  assertNoSetupVarsOnHost(envJson, runtime, stepOwner(ctx.stepKey));
  assertNoEnvironmentConnectors(
    environment,
    stepOwner(ctx.stepKey) ?? "Inline environment:",
  );
  return {
    kind: "inline",
    ...(runtime === undefined ? {} : { runtime }),
    envJson,
  };
}
