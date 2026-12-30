import type { ZodObject, ZodRawShape, ZodType } from "zod";
import { schemaToJson } from "./json-schema";
import type {
  AnyStepFeature,
  FeatureResultExtensions,
  Grant,
} from "./step-features";
import { hasGrantRequests } from "./step-features";
import { collectSaveOutputs, type SaveOutputsRule } from "./files-features";
import {
  createPromptTemplateContext,
  type PromptTemplateContext,
} from "./prompt-template";
import type { CliHealthCheck, ToolHealthCheck } from "../generated/types.gen";
import type { EnvRecord, PromptEnvContext } from "./env";
import {
  compileEnvironment,
  knownEnvironmentVars,
  type InlineStepEnvironment,
  type NamedStepEnvironment,
} from "./runtime";
import {
  assertRepoFitsEnvironment,
  compileRepo,
  type RepoField,
  type RepoSpec,
} from "./repo";
import {
  assertNoAgentBasicPlaceholders,
  mergeStepConnectors,
} from "./compile-connectors";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import type { MountableConnector } from "../connectors/define-connector";
import type { BuiltInError, ConversationResult } from "../pipelines/types";
import {
  compileStepConcurrency,
  compileStepErrors,
  compileStepTurns,
  compileStepRetry,
  toStepHandle,
  type StepHandle,
} from "./step-handle";
import { AuthoringError } from "../pipelines/errors";
import { collectGrants } from "./collect-grants";
import type {
  StepConcurrencySetting,
  StepDefinitionSpec,
  StepRetryEntry,
  StepTurns,
} from "./step-definition-spec";

export type {
  McpToolCallSpec,
  StepConcurrency,
  StepConcurrencySetting,
  StepDefinitionEntrypointJson,
  StepDefinitionSpec,
  StepLogArchive,
  StepLogs,
  StepRetryEntry,
  StepTurns,
} from "./step-definition-spec";

/** One `defineStep({ healthChecks })` entry: a `cli` check or a non-MCP `tool` check. */
export type StepHealthCheckInput =
  Omit<ToolHealthCheck, "mcp"> | CliHealthCheck;

/** The value of `defineStep({ healthChecks })`. */
export type StepHealthChecksInput = StepHealthCheckInput[];

// Forces TS to eagerly resolve a computed object type (mapped type,
// conditional, or generic alias application) into its final resolved shape
// wherever it's substituted in, rather than displaying the unresolved alias
// name + type args in hovers and error messages. Also collapses no-op
// intersection members (e.g. `T & Record<never, never>`) since it recomputes
// the combined key set rather than preserving the intersection structurally.
type Prettify<T> = { [K in keyof T]: T[K] } & {};

export type DefineStepInput<
  TInput extends ZodType = ZodType,
  TResult extends ZodType = ZodType,
  TEnv extends EnvRecord = EnvRecord,
  TNamed extends NamedStepEnvironment | undefined =
    NamedStepEnvironment | undefined,
> = {
  key: string;
  name: string;
  description?: string | null;
  /**
   * @deprecated Ignored: the server numbers step versions. Push warns when
   * it is set; it will be removed in a later release.
   */
  version?: number;
  /**
   * A named environment, by name or by `defineEnvironment` handle, or an
   * inline runtime, checkout branch and variables (`vars`). Declare it before
   * `agentPrompt` and a `repo` function so their `env` is typed from the
   * handle's or the inline `vars`: only declared, non-secret keys.
   */
  environment?: InlineStepEnvironment<TInput["_output"], TEnv> | TNamed;
  repo?: RepoField<
    TInput["_output"],
    TResult["_output"],
    RepoSpec,
    PromptEnvContext<TEnv, TNamed>
  >;
  agentPrompt:
    | string
    | ((
        context: PromptTemplateContext<
          TInput["_output"],
          PromptEnvContext<TEnv, TNamed>
        >,
      ) => string);
  input?: TInput;
  result?: TResult;
  features?: AnyStepFeature[];
  /**
   * The step's connectors, built with `defineConnector` (with a `backend`)
   * and keyed by the step's own name for each. Each contributes its server,
   * its health checks (run before `healthChecks`) and its env vars (a
   * same-named `environment.vars` entry wins).
   */
  connectors?: Record<string, MountableConnector>;
  /**
   * `cli` checks and `tool` checks for plugin or built-in tools. MCP checks
   * belong on the connector's `defineConnector({ healthChecks })`.
   */
  healthChecks?: StepHealthChecksInput | null;
  status?: "draft" | "active";
  /**
   * Error names this step can fail with, beyond the built-in ones. A
   * pipeline's `retry.on` and `catch.on` may name them.
   */
  errors?: readonly string[];
  /**
   * How a standalone Task of this step retries: a turn that fails with an
   * error named in `on` (built-in or declared in `errors`) gets up to
   * `maxAttempts` attempts in total, the first included, so `1` never
   * retries. Omitted means no retry. A pipeline step uses its node's
   * `.retry(...)` instead.
   */
  retry?: readonly StepRetryEntry[];
  /**
   * Makes the step a conversation: its Task pauses for a person when the
   * agent hands over, and a reply is its next turn. It ends when the agent
   * finishes it, submits findings, or uses its `max` turns. Omitted means a
   * hand-over ends the Task. A pipeline node may lower or raise `max` with
   * `.settings({ maxTurns })`. `Features.grantRequests()` needs it.
   */
  turns?: StepTurns;
  /**
   * How many live Tasks of this step may run at once (`max`), and how many
   * more may wait for a slot (`waiting`). Anything past that is dropped.
   * Omitted means no limit. Pipeline nodes can't override it.
   *
   * By default the limit is per work item, and doesn't apply to Tasks with
   * no work item (scheduled Tasks, Slack mentions). `per: "project"` makes
   * it one limit for the whole project, which applies to every Task of the
   * step, Slack mentions and scheduled Tasks included.
   *
   * Pass a `defineConcurrencyGroup` handle to share a named group's limit
   * with other steps, or an array of at most one inline limit and two
   * handles to stack them: a Task starts only when every group it joins has
   * room. Each named group has its own `per`.
   */
  concurrency?: StepConcurrencySetting;
};

// A step's effective result type: its own `result` schema's output merged
// with whatever its features contribute. `Prettify` collapses the
// `& Record<never, never>` that `FeatureResultExtensions` contributes when
// `features` is omitted (the common case), so hovers show the plain result
// shape instead of a redundant empty-intersection member.
// Exported so `define-code-step.ts` can give `defineCodeStep()`'s `fn` the same
// feature-extended return type `defineStep()` gives its result schema.
export type EffectiveResult<
  TResult,
  TFeatures extends ReadonlyArray<AnyStepFeature>,
> = Prettify<TResult & FeatureResultExtensions<TFeatures>>;

/**
 * A `defineStep` handle's result type: `ConversationResult` when the step has
 * no `result` and no feature adds result fields (a conversation step), else
 * its effective result.
 */
export type DefineStepResult<
  TResult extends ZodType,
  TFeatures extends ReadonlyArray<AnyStepFeature>,
> = ZodType extends TResult
  ? [keyof FeatureResultExtensions<TFeatures>] extends [never]
    ? ConversationResult
    : EffectiveResult<TResult["_output"], TFeatures>
  : EffectiveResult<TResult["_output"], TFeatures>;

/**
 * Rejects the removed MCP authoring paths for JS callers the types don't
 * reach: `mcpServers`, and a `healthChecks` entry carrying `mcp`.
 */
/** Throws for `mcpServers` or `mcps`, which `connectors` replaced. */
export function assertNoLegacyMcpFields(
  config: object & { key: string },
): void {
  for (const field of ["mcpServers", "mcps"]) {
    if (!(field in config)) continue;
    throw new AuthoringError(
      "STEP_FIELD_UNSUPPORTED",
      `Step "${config.key}": ${field} is not supported. Declare each MCP server with defineConnector({ backend: Mcp.remote(...) | Mcp.local(...) | Mcp.ref(...), ... }) and list it under connectors.`,
    );
  }
}

function assertStepMcpInput(config: {
  key: string;
  healthChecks?: StepHealthChecksInput | null;
}): void {
  assertNoLegacyMcpFields(config);
  (config.healthChecks ?? []).forEach((check, index) => {
    if (!("mcp" in check)) return;
    throw new AuthoringError(
      "STEP_HEALTH_CHECKS_UNSUPPORTED",
      `Step "${config.key}" healthChecks: check #${String(index + 1)} sets mcp, but MCP health checks are declared on the connector with defineConnector({ healthChecks }).`,
    );
  });
}

/** The spec's `saveOutputs` field, omitted when the step has none. */
export function saveOutputsField(
  stepKey: string,
  features: readonly AnyStepFeature[],
  grants: readonly Grant[],
): { saveOutputs?: SaveOutputsRule[] } {
  const saveOutputs = collectSaveOutputs(stepKey, features, grants);
  return saveOutputs.length > 0 ? { saveOutputs } : {};
}

/**
 * Defines an agent step: a prompt the worker's agent runs, with typed input
 * and result schemas. Returns a callable step handle: a pipeline or
 * automation calls it with its input (`triage({ ticket })`), and push
 * publishes it. Use `defineCodeStep` for a step that runs a function instead.
 *
 * The prompt, environment and `repo` callbacks run once, here, against
 * placeholders. Format checks (key syntax, cron, devcontainer paths, …) run
 * on the server at push; this only throws for misuse of the builder.
 *
 * @example
 * ```ts
 * import { defineStep, Env } from "@scarn/sdk";
 * import { z } from "zod";
 *
 * export const triage = defineStep({
 *   key: "triage",
 *   name: "Triage",
 *   input: z.object({ ticket: z.string() }),
 *   result: z.object({ severity: z.enum(["low", "high"]) }),
 *   errors: ["NoAccess"],
 *   environment: { vars: { BASE_URL: Env.inherit() } },
 *   agentPrompt: ({ input, env }) =>
 *     `Triage ${input.ticket} against ${env.BASE_URL} and rate its severity.`,
 * });
 * ```
 *
 * @throws {AuthoringError} When the config misuses the builder. Codes
 * include `STEP_FIELD_UNSUPPORTED` (`mcpServers`/`mcps`),
 * `STEP_HEALTH_CHECKS_UNSUPPORTED` (an `mcp` health check),
 * `STEP_GRANT_UNSUPPORTED` (a code-step-only grant), `STEP_GRANT_DUPLICATE`,
 * `STEP_TURNS_REQUIRED` / `STEP_TURNS_INVALID`, `STEP_ERROR_NAME_EMPTY` /
 * `STEP_ERROR_NAME_DUPLICATE`, `STEP_RETRY_INVALID` /
 * `STEP_RETRY_ERROR_UNKNOWN`, `STEP_CONCURRENCY_INVALID` /
 * `STEP_CONCURRENCY_GROUP_DUPLICATE`, `STEP_REPO_INVALID` /
 * `STEP_REPO_BASE_BRANCH_INVALID` / `STEP_REPO_COMMIT_INVALID`,
 * `STEP_FILES_GRANT_MISSING`,
 * `STEP_CONNECTOR_INVALID` / `STEP_CONNECTOR_BASIC_UNSUPPORTED` (and the
 * mounted connector's own `CONNECTOR_*` codes), `ENV_SECRET_STATIC` /
 * `ENV_HEADER_ONLY` for `environment.vars`, and the `ENVIRONMENT_*` codes
 * for a misused `environment` (a `branch`, setup vars on `Runtime.host()`,
 * a handle with required inputs left unbound).
 */
export function defineStep<
  TInput extends ZodType = ZodType,
  TResult extends ZodType = ZodType,
  const TFeatures extends ReadonlyArray<AnyStepFeature> = never[],
  TEnv extends EnvRecord = EnvRecord,
  const TErrors extends string = never,
  TNamed extends NamedStepEnvironment | undefined = undefined,
>(
  config: Omit<
    DefineStepInput<TInput, TResult, TEnv, TNamed>,
    "features" | "errors" | "retry"
  > & {
    features?: TFeatures;
    errors?: readonly TErrors[];
    retry?: readonly {
      on: readonly (BuiltInError | TErrors)[];
      maxAttempts: number;
    }[];
  },
): StepHandle<
  TInput["_output"],
  DefineStepResult<TResult, TFeatures>,
  TErrors
> {
  const features = (config.features ?? []) as AnyStepFeature[];
  const grants = collectGrants(config.key, features);
  const storeGrant = grants.find((grant) => grant.resource === "store");
  if (storeGrant !== undefined) {
    throw new AuthoringError(
      "STEP_GRANT_UNSUPPORTED",
      `Step "${config.key}": Features.store.${storeGrant.action}({ namespace: ${JSON.stringify(storeGrant.namespace)} }) is for code steps only. An agent step has no context.store; use it in defineCodeStep().`,
    );
  }
  if (
    grants.some(
      (grant) =>
        grant.resource === "workItem" &&
        grant.action === "update" &&
        grant.scope === "project",
    )
  ) {
    throw new AuthoringError(
      "STEP_GRANT_UNSUPPORTED",
      `Step "${config.key}": Features.workItems.update({ scope: "project" }) is for code steps only. Use it in defineCodeStep(), or use scope "self" or "children" here.`,
    );
  }

  // Merge each feature's result extension into the base schema.
  let effectiveResult: ZodType | undefined = config.result;
  for (const feature of features) {
    if (!feature._resultExtension) continue;
    effectiveResult = effectiveResult
      ? (effectiveResult as ZodObject<ZodRawShape>).extend(
          feature._resultExtension.shape,
        )
      : feature._resultExtension;
  }

  const basePrompt =
    typeof config.agentPrompt === "function"
      ? config.agentPrompt(
          createPromptTemplateContext<
            TInput["_output"],
            PromptEnvContext<TEnv, TNamed>
          >(),
        )
      : config.agentPrompt;

  // Append each feature's prompt addition.
  let effectivePrompt: string = basePrompt;
  for (const feature of features) {
    if (feature._promptAddition) {
      effectivePrompt = effectivePrompt
        ? `${effectivePrompt}\n\n${feature._promptAddition}`
        : feature._promptAddition;
    }
  }

  const inputSchemaJson = config.input ? schemaToJson(config.input) : null;
  const environment = compileEnvironment(config.environment, {
    stepKey: config.key,
    inputSchemaJson,
  });
  const repo = compileRepo(config.repo, { stepKey: config.key });
  assertRepoFitsEnvironment(
    repo,
    knownEnvironmentVars(config.environment, environment),
    { stepKey: config.key },
  );
  assertStepMcpInput(config);
  assertNoAgentBasicPlaceholders(config.key, config.connectors);
  const mcpFields = mergeStepConnectors(config.key, {
    connectors: config.connectors,
    healthChecks: config.healthChecks,
    envJson: environment?.kind === "inline" ? environment.envJson : null,
  });

  const concurrency = compileStepConcurrency(config.key, config.concurrency);
  const resultSchemaJson = effectiveResult
    ? schemaToJson(effectiveResult)
    : null;

  const spec: StepDefinitionSpec = {
    key: config.key,
    name: config.name,
    description: config.description ?? null,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- recorded so push can warn
    ...(config.version !== undefined ? { version: config.version } : {}),
    kind: "user_defined",
    status: config.status ?? "active",
    environment,
    prompt: effectivePrompt,
    inputSchemaJson,
    resultSchemaJson,
    opencodeMcpJson: mcpFields.opencodeMcpJson,
    healthChecksJson: mcpFields.healthChecksJson,
    ...(repo !== undefined ? { repo } : {}),
    errors: compileStepErrors(config.key, config.errors),
    retryJson: compileStepRetry(config.key, config.retry, config.errors ?? []),
    ...compileStepTurns(config.key, config.turns, {
      grantRequests: hasGrantRequests(features),
    }),
    ...concurrency.fields,
    ...(grants.length > 0 ? { grants } : {}),
    ...(hasGrantRequests(features) ? { grantRequests: true as const } : {}),
    ...saveOutputsField(config.key, features, grants),
  };
  return toStepHandle(spec, {
    environmentHandle: isEnvironmentHandle(config.environment)
      ? config.environment
      : undefined,
    concurrencyGroupHandles: concurrency.handles,
    connectors: Object.values(config.connectors ?? {}),
  }) as StepHandle<
    TInput["_output"],
    DefineStepResult<TResult, TFeatures>,
    TErrors
  >;
}
