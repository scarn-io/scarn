import type { ZodObject, ZodRawShape, ZodType } from "zod";
import { schemaToJson } from "./json-schema";
import type {
  AnyStepFeature,
  FeatureResultExtensions,
  FilesGrant,
  Grant,
  StoreGrant,
} from "./step-features";
import { hasGrantRequests } from "./step-features";
import { collectSaveOutputs, type SaveOutputsRule } from "./files-features";
import {
  createPromptTemplateContext,
  type PromptTemplateContext,
} from "./prompt-template";
import {
  stepHealthChecksInputSchema,
  type HealthChecksInput,
  type StepHealthChecksInput,
} from "../../health-checks";
import type { OpenCodeMcpServers } from "../../opencode-mcp";
import type { RepoConfigInput } from "../../repo-config";
import type { EnvRecord, PromptEnvContext } from "./env";
import {
  compileEnvironment,
  knownEnvironmentVars,
  type CompiledEnvironment,
  type InlineStepEnvironment,
  type NamedStepEnvironment,
} from "./runtime";
import {
  assertBaseBranchFitsEnvironment,
  compileRepo,
  type RepoField,
  type RepoSpec,
} from "./repo";
import {
  assertNoAgentBasicPlaceholders,
  mergeStepConnectors,
} from "./compile-connectors";
import { isEnvironmentHandle } from "../../push/code-step-lookup";
import type { MountableConnector } from "../../connectors/define-connector";
import type { ConcurrencyGroupHandle } from "../concurrency-groups/define-concurrency-group";
import type { ArgsTemplate } from "./args-template";
import type { JsonSchema } from "../../contracts/pipeline-document/json";
import type { BuiltInError, ConversationResult } from "../../pipelines/types";
import type { StepErrorOptions } from "./step-error";
import {
  compileStepConcurrency,
  compileStepErrors,
  compileStepTurns,
  compileStepRetry,
  toStepHandle,
  type StepHandle,
} from "./step-handle";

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

/**
 * A step's concurrency limit: `max` live Tasks, `waiting` more waiting.
 * `per` is what the limit is counted by: each work item (`"workItem"`, the
 * default) or the whole project (`"project"`).
 */
export type StepConcurrency = {
  max: number;
  waiting: number;
  per?: "workItem" | "project";
};

/**
 * What a step's `concurrency` option takes: an inline limit, a named group
 * from `defineConcurrencyGroup`, or an array of at most one inline limit and
 * two named groups. A Task starts only when every one of them has room.
 */
export type StepConcurrencySetting =
  | StepConcurrency
  | ConcurrencyGroupHandle
  | readonly (StepConcurrency | ConcurrencyGroupHandle)[];

/**
 * When a code step's run log is archived. `always` (the default) keeps every
 * run's log. `on-failure` keeps the logs of failed, cancelled and timed-out
 * runs and of runs a person started, such as Run now; a succeeded run
 * started by a schedule, an automation or a pipeline is not kept and doesn't
 * count toward log storage.
 */
export type StepLogArchive = "always" | "on-failure";

/** A code step's `logs` setting. */
export type StepLogs = {
  archive: StepLogArchive;
};

/**
 * A step's `turns` setting: the Task pauses on hand-over until it's
 * `"finished"`, for at most `max` hand-overs.
 */
export type StepTurns = {
  until: "finished";
  max: number;
};

/** One `retry` entry: the same shape as a pipeline node's `retry`. */
export type StepRetryEntry = {
  on: readonly string[];
  /** Total attempts per turn, including the first; `1` never retries. */
  maxAttempts: number;
};

/**
 * A `kind: "code"` step's portable entrypoint, once resolved by
 * `collect-definitions.ts`: the repo-relative file that defines the step. The
 * worker finds the step inside that file by its `key`.
 */
export type StepDefinitionEntrypointJson = {
  sourceFile: string;
};

/**
 * A `kind: "mcp_tool"` step's tool call spec: the server key in
 * `opencodeMcpJson`, the tool's name on that server, the compiled args
 * template, and the catalog's JSON Schemas for the tool.
 */
export type McpToolCallSpec = {
  server: string;
  tool: string;
  argsTemplate: ArgsTemplate;
  toolSchemas: {
    input: JsonSchema;
    output: JsonSchema | null;
  };
};

export type StepDefinitionSpec = {
  key: string;
  name: string;
  description: string | null;
  /**
   * The deprecated `version` the definition set, kept only so push can warn
   * that it's ignored; never sent. The server numbers step versions.
   */
  version?: number;
  kind: "user_defined" | "code" | "mcp_tool";
  status: "draft" | "active" | "archived";
  environment: CompiledEnvironment;
  /**
   * Repository access. Omitted means the server resolves the default; shared
   * repo resolution defaults to `readWrite` for every runtime.
   */
  repo?: RepoConfigInput;
  prompt: string | null;
  inputSchemaJson: Record<string, unknown> | null;
  resultSchemaJson: Record<string, unknown> | null;
  opencodeMcpJson: OpenCodeMcpServers | null;
  healthChecksJson: HealthChecksInput | null;
  /** Error names the step declares besides the built-in ones. */
  errors?: readonly string[];
  /**
   * The step's `retry` policy for standalone Tasks. Not `retry`: that name is
   * the handle's pipeline chain method.
   */
  retryJson?: StepRetryEntry[];
  /**
   * The step's `turns.max`: how many times its Task may hand over and pause.
   * Omitted means default mode, where a hand-over ends the Task.
   */
  maxTurns?: number;
  /** The step's concurrency limit; omitted means no limit. */
  concurrency?: StepConcurrency;
  /** Keys of the named concurrency groups the step's Tasks join; omitted means none. */
  concurrencyGroups?: readonly string[];
  /** `kind === "code"` only: when run logs are archived; omitted means `always`. */
  logs?: StepLogs;
  /**
   * What the step's Tasks may do to work items, from its
   * `Features.workItems.*` features. Every Task may also read its own.
   */
  grants?: readonly Grant[];
  /**
   * True when the step attaches `Features.grantRequests()`, so its Tasks may
   * ask a person for more grants; omitted otherwise.
   */
  grantRequests?: true;
  /**
   * The step's `Features.files.saveOutputs` rules: outputs a succeeded run
   * copies into the project's Files. Omitted means none.
   */
  saveOutputs?: readonly SaveOutputsRule[];
  /**
   * `kind === "code"` only: the live function of a spec produced by
   * `codeStep()`: the step's `fn`, wrapped to add `connectors` to its context
   * when the step mounts connectors. The runner supplies `artifactsDir` and `fail`.
   * Code-step discovery (`findCodeStepInModule`) reads it to
   * find the function to run. `collect-definitions.ts` strips it from the
   * copy it pushes, since a function cannot be serialized into the push
   * request; the original spec keeps it.
   */
  // A live function reference, deliberately untyped at this boundary — its
  // real input/result types live on the `StepHandle` `codeStep()` returns,
  // not on the plain `StepDefinitionSpec` wire shape itself.
  entrypoint?: {
    fn: (
      // eslint-disable-next-line local/no-unknown-parameter-type
      input: unknown,
      context: {
        artifactsDir: string;
        fail: (
          name: string,
          message: string,
          options?: StepErrorOptions,
        ) => never;
      },
    ) => unknown;
  };
  /** `kind === "code"` only, present after `collect-definitions.ts` has run. */
  entrypointJson?: StepDefinitionEntrypointJson | null;
  /** `kind === "mcp_tool"` only: the one tool the step calls. */
  toolCall?: McpToolCallSpec;
};

// A step's effective result type: its own `result` schema's output merged
// with whatever its features contribute. `Prettify` collapses the
// `& Record<never, never>` that `FeatureResultExtensions` contributes when
// `features` is omitted (the common case), so hovers show the plain result
// shape instead of a redundant empty-intersection member.
// Exported so `define-code-step.ts` can give `codeStep()`'s `fn` the same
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
    throw new Error(
      `Step "${config.key}": ${field} is not supported. Declare each MCP server with defineConnector({ backend: Mcp.remote(...) | Mcp.local(...) | Mcp.ref(...), ... }) and list it under connectors.`,
    );
  }
}

function assertStepMcpInput(config: {
  key: string;
  healthChecks?: StepHealthChecksInput | null;
}): void {
  assertNoLegacyMcpFields(config);
  if (config.healthChecks == null) return;
  const parsed = stepHealthChecksInputSchema.safeParse(config.healthChecks);
  if (parsed.success) return;
  const issues = parsed.error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.map(String).join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
  throw new Error(
    `Step "${config.key}" healthChecks: ${issues}. MCP health checks are declared on the connector with defineConnector({ healthChecks }).`,
  );
}

/**
 * The grants a step's features carry, at most one per resource, action, scope
 * and `keyPrefix`. Store grants are kept one per namespace: a `write`
 * covers a `read` of the same namespace, which is dropped. Files grants are
 * kept one per action and path.
 */
/** The spec's `saveOutputs` field, omitted when the step has none. */
export function saveOutputsField(
  stepKey: string,
  features: readonly AnyStepFeature[],
  grants: readonly Grant[],
): { saveOutputs?: SaveOutputsRule[] } {
  const saveOutputs = collectSaveOutputs(stepKey, features, grants);
  return saveOutputs.length > 0 ? { saveOutputs } : {};
}

export function collectGrants(
  stepKey: string,
  features: readonly AnyStepFeature[],
): Grant[] {
  const grants: Grant[] = [];
  const seen = new Set<string>();
  const storeGrants = new Map<string, StoreGrant>();
  const filesGrants = new Map<string, FilesGrant>();
  for (const feature of features) {
    const grant = feature._grant;
    if (!grant) continue;
    if (grant.resource === "files") {
      const key = `${grant.action}:${grant.path}`;
      if (filesGrants.has(key)) {
        throw new Error(
          `Step "${stepKey}": more than one Features.files.${grant.action}({ path: ${JSON.stringify(grant.path)} }). Attach each files grant once.`,
        );
      }
      filesGrants.set(key, { ...grant });
      continue;
    }
    if (grant.resource === "store") {
      const held = storeGrants.get(grant.namespace);
      if (held?.action === grant.action) {
        throw new Error(
          `Step "${stepKey}": more than one Features.store.${grant.action}({ namespace: ${JSON.stringify(grant.namespace)} }). Attach each store grant once.`,
        );
      }
      if (held?.action !== "write") {
        storeGrants.set(grant.namespace, { ...grant });
      }
      continue;
    }
    const keyPrefix = "keyPrefix" in grant ? grant.keyPrefix : undefined;
    const key = `${grant.resource}:${grant.action}:${grant.scope}:${keyPrefix ?? ""}`;
    if (seen.has(key)) {
      const prefixText =
        keyPrefix === undefined
          ? ""
          : `, keyPrefix: ${JSON.stringify(keyPrefix)}`;
      throw new Error(
        `Step "${stepKey}": more than one Features.${grant.resource}s.${grant.action}({ scope: "${grant.scope}"${prefixText} }). Attach each work item grant once.`,
      );
    }
    seen.add(key);
    grants.push(
      "labels" in grant && grant.labels
        ? { ...grant, labels: [...grant.labels] }
        : { ...grant },
    );
  }
  return [...grants, ...storeGrants.values(), ...filesGrants.values()];
}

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
    throw new Error(
      `Step "${config.key}": Features.store.${storeGrant.action}({ namespace: ${JSON.stringify(storeGrant.namespace)} }) is for code steps only. An agent step has no context.store; use it in codeStep().`,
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
    throw new Error(
      `Step "${config.key}": Features.workItems.update({ scope: "project" }) is for code steps only. Use it in codeStep(), or use scope "self" or "children" here.`,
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
  assertBaseBranchFitsEnvironment(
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
