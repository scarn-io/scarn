import type { ZodObject, ZodRawShape, ZodType } from "zod";
import { schemaToJson } from "./json-schema";
import type {
  EffectiveResult,
  StepConcurrencySetting,
  StepDefinitionSpec,
  StepLogs,
  StepRetryEntry,
} from "./define-step";
import type { BuiltInError } from "../pipelines/types";
import {
  compileStepConcurrency,
  compileStepErrors,
  compileStepLogs,
  compileStepRetry,
  toStepHandle,
  type StepHandle,
} from "./step-handle";
import { DEFAULT_CODE_STEP_RUNTIME_ID } from "../managed-runtimes";
import {
  compileEnvironment,
  knownEnvironmentVars,
  Runtime,
  type InlineCodeStepEnvironment,
  type NamedStepEnvironment,
} from "./runtime";
import type { EnvRecord, PromptEnvContext } from "./env";
import type { CodeStepFeature, FeatureGrants, Grant } from "./step-features";
import { hasGrantRequests } from "./step-features";
import { assertNoLegacyMcpFields, saveOutputsField } from "./define-step";
import { collectGrants } from "./collect-grants";
import {
  createCodeStepWorkItemsClient,
  grantsHaveWorkItemsClient,
  type HasWorkItemsClient,
  type WorkItemsClient,
} from "./code-step-work-items-client";
import {
  createCodeStepStoreClient,
  grantsHaveStoreClient,
  type HasStoreClient,
  type StoreClient,
} from "./code-step-store-client";
import {
  createCodeStepFilesClient,
  grantsHaveFilesClient,
  type FilesClient,
  type HasFilesClient,
} from "./code-step-files-client";
import {
  assertRepoFitsEnvironment,
  compileRepo,
  type RepoField,
  type RepoSpec,
} from "./repo";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import { mergeStepConnectors } from "./compile-connectors";
import type { MountableConnector } from "../connectors/define-connector";
import {
  createCodeStepMcpClient,
  type ConnectorClients,
} from "./code-step-mcp-client";
import { UNKNOWN_CODE_STEP_RUN, type CodeStepRun } from "./code-step-run";
import type { StepErrorOptions } from "./step-error";
import { AuthoringError } from "../pipelines/errors";

/**
 * A code step's `connectors`: connectors with a backend, keyed by the step's
 * own name for each.
 */
export type CodeStepConnectors = Record<string, MountableConnector>;

/**
 * Fails the step with a pipeline error name: a built-in one or one the step
 * declares in `errors`. The Task fails with that name, so a pipeline's
 * `retry` and `catch` can match it.
 */
export type CodeStepFail<TErrors extends string = never> = (
  name: BuiltInError | TErrors,
  message: string,
  options?: StepErrorOptions,
) => never;

/**
 * What a code step's `fn` gets besides its input. `connectors` is present
 * only when the step declares `connectors`: one client per key. `workItems` is present
 * only when its features grant `read`, `create` or `update` on `project`, with
 * the methods those grants allow. `store` is present only when its features
 * include `Features.store.*`: reads with `read`, writes too with `write`.
 * `files` is present only when they include `Features.files.*`: reads with
 * any, `write` with `write` or `delete`, `delete` and `move` with `delete`.
 */
export type CodeStepContext<
  TConnectors extends CodeStepConnectors = Record<never, never>,
  TErrors extends string = never,
  TGrants extends Grant = never,
> = {
  /**
   * Absolute path of the step-artifacts folder, which already exists. Write
   * a file here and return its path relative to this folder with
   * `Artifact.path(...)` to fill an artifact field.
   */
  artifactsDir: string;
  /**
   * Throws a `StepError` whose name the worker reports as the Task's error.
   * Only built-in names and the step's `errors` type-check here; a bare
   * `throw new StepError(...)` works too, and the worker reports any other
   * name as `Scarn.StepFailed`. In a unit test, pass `failStep`.
   */
  fail: CodeStepFail<TErrors>;
  /**
   * The run the step is in, so it can link back to itself with
   * `run.taskRunUrl`. In a unit test, pass `createFakeRun(...)`.
   */
  run: CodeStepRun;
} & ([keyof TConnectors] extends [never]
  ? unknown
  : { connectors: ConnectorClients<TConnectors> }) &
  (HasWorkItemsClient<TGrants> extends true
    ? { workItems: WorkItemsClient<TGrants> }
    : unknown) &
  (HasStoreClient<TGrants> extends true
    ? { store: StoreClient<TGrants> }
    : unknown) &
  (HasFilesClient<TGrants> extends true
    ? { files: FilesClient<TGrants> }
    : unknown);

export type CodeStepFn<
  TInput,
  TResult,
  TConnectors extends CodeStepConnectors = Record<never, never>,
  TErrors extends string = never,
  TGrants extends Grant = never,
> = (
  input: TInput,
  context: CodeStepContext<TConnectors, TErrors, TGrants>,
) => TResult | Promise<TResult>;

export type DefineCodeStepInput<
  TInput extends ZodType = ZodType,
  TResult extends ZodType = ZodType,
  TFeatures extends ReadonlyArray<CodeStepFeature> = never[],
  TEnv extends EnvRecord = EnvRecord,
  TNamed extends NamedStepEnvironment | undefined =
    NamedStepEnvironment | undefined,
  TConnectors extends CodeStepConnectors = Record<never, never>,
  TErrors extends string = never,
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
   * The step's own implementation. It may be an inline arrow or a reference
   * to a function declared elsewhere; it does not need to be exported. Only
   * the file that defines the step is pushed (as `{ sourceFile }`), and the
   * worker re-imports that file from the repo checkout and finds the step by
   * `key`, so closures and module-level helpers keep working. The step must
   * be exported by name from that file.
   *
   * Typed against `EffectiveResult`, not the bare `resultSchema` output, so
   * a step with `features: [Features.notifications()]` can return the
   * `$scarn_notifications_v1` field (e.g. via `Notify.inApp(...)`)
   * without a type error.
   *
   * With `connectors`, the context also carries `connectors`, whose clients
   * call the connectors' tools through the worker during a run. In a unit test, pass `createFakeConnectorClients(...)`
   * instead.
   *
   * `context.fail(name, message)` fails the step with a named error.
   *
   * With `Features.workItems.*` grants on `project`, the context also carries
   * `workItems`. In a unit test, pass `createFakeWorkItems(features)`.
   *
   * With `Features.store.*` grants, the context also carries `store`, whose
   * writes commit when they return. In a unit test, pass
   * `createFakeStore(features)`.
   *
   * With `Features.files.*` grants, the context also carries `files`, whose
   * writes commit when they return. In a unit test, pass
   * `createFakeFiles(features)`.
   *
   * `context.run` says which run the step is in. In a unit test, pass
   * `createFakeRun()`.
   *
   * The fakes are exported from `@scarn/sdk/testing`.
   */
  fn: CodeStepFn<
    TInput["_output"],
    EffectiveResult<TResult["_output"], TFeatures>,
    TConnectors,
    NoInfer<TErrors>,
    FeatureGrants<TFeatures>
  >;
  inputSchema?: TInput;
  resultSchema?: TResult;
  /**
   * The connectors `fn` calls, built with `defineConnector` (with a `backend`)
   * and keyed by the step's own name for each (a connector with a tool
   * catalog gets typed methods). Each connector's health checks run
   * before `fn`.
   */
  connectors?: TConnectors;
  /**
   * Step features to attach — unlike `defineStep()`, only each feature's
   * `_resultExtension` applies here (there is no prompt to append
   * to on a `kind: "code"` step). `Features.workItems.read`, `create` and
   * `update` on `project` give `fn` a `context.workItems`; any other work item
   * feature is a type error and throws, since a code step has no agent tools
   * to use it with.
   */
  features?: TFeatures;
  /**
   * A named environment (its name or `defineEnvironment` handle), or inline
   * runtime and environment variables (`vars`).
   * The function reads the variables back through `process.env`; unlike
   * `defineStep()`, there is no typed `env` argument to `fn`.
   *
   * For an inline environment, omitting `runtime` compiles to
   * `Runtime.managed.bun1()`, a worker-supplied container.
   * `Runtime.devcontainer()` opts into the project's own container, which must
   * then provide a JS runtime for the runner script.
   *
   * `Runtime.host()` is not supported: a code step runs repo code, so it needs
   * a workspace, and the host runtime has none. It is a type error here and
   * `validateDefinitionSpecs` rejects it for hand-built specs.
   * A handle whose runtime is host throws here; a name's runtime is checked by
   * the worker after resolution.
   *
   * `repo` follows the same rules as for `defineStep()`; `result` is typed from
   * `resultSchema`.
   */
  environment?: InlineCodeStepEnvironment<TInput["_output"], TEnv> | TNamed;
  /** `env` is typed from the environment as `defineStep()`'s prompt `env` is. */
  repo?: RepoField<
    TInput["_output"],
    TResult["_output"],
    RepoSpec,
    PromptEnvContext<TEnv, TNamed>
  >;
  status?: "draft" | "active";
  /**
   * Error names this step can fail with, beyond the built-in ones. A
   * pipeline's `retry.on` and `catch.on` may name them.
   */
  errors?: readonly TErrors[];
  /** As `defineStep()`'s `retry`: how a standalone Task of this step retries. */
  retry?: readonly StepRetryEntry[];
  /**
   * As `defineStep()`'s `concurrency`: per work item by default, or one
   * limit for the whole project with `per: "project"`. Also takes a
   * `defineConcurrencyGroup` handle, or an array of at most one inline limit
   * and two handles; a Task starts only when every group has room.
   */
  concurrency?: StepConcurrencySetting;
  /**
   * When the step's run logs are archived. `{ archive: "on-failure" }` skips
   * the log of a succeeded run that no person started, such as a scheduled
   * sync, so it doesn't count toward log storage. Failed runs and Run now
   * always keep theirs. Omitted means `{ archive: "always" }`.
   */
  logs?: StepLogs;
};

type EntrypointFn = NonNullable<StepDefinitionSpec["entrypoint"]>["fn"];

/**
 * The function the worker runs. With `connectors` it wraps `fn` to add
 * `connectors` to the worker's context, and with work item grants on `project` to add
 * `workItems`; the clients read the bridge env on their first call, so the
 * runner script stays unaware of them. Otherwise it is `fn` itself, which step
 * lookup compares by reference. The runner supplies `artifactsDir`, `fail` and
 * `run`; the wrapper fills `run` with nulls for a worker too old to send it.
 */
function entrypointFn(
  fn: (input: never, context: never) => unknown,
  connectors: CodeStepConnectors | undefined,
  grants: readonly Grant[],
): EntrypointFn {
  const run = fn as EntrypointFn;
  const extras: Record<string, unknown> = {};
  if (connectors !== undefined && Object.keys(connectors).length > 0) {
    extras["connectors"] = createCodeStepMcpClient(connectors);
  }
  if (grantsHaveWorkItemsClient(grants)) {
    extras["workItems"] = createCodeStepWorkItemsClient(grants);
  }
  if (grantsHaveStoreClient(grants)) {
    extras["store"] = createCodeStepStoreClient(grants);
  }
  if (grantsHaveFilesClient(grants)) {
    extras["files"] = createCodeStepFilesClient(grants);
  }
  if (Object.keys(extras).length === 0) return run;
  return (input, context) =>
    run(input, {
      ...context,
      run: context.run ?? UNKNOWN_CODE_STEP_RUN,
      ...extras,
    });
}

/** Throws for a work item grant a code step may not hold. Store and files grants all fit. */
function assertCodeStepGrants(stepKey: string, grants: readonly Grant[]): void {
  for (const grant of grants) {
    if (
      grant.resource === "store" ||
      grant.resource === "files" ||
      grant.scope === "project"
    ) {
      continue;
    }
    throw new AuthoringError(
      "STEP_GRANT_UNSUPPORTED",
      `Step "${stepKey}": a code step may only use Features.workItems.read, create and update with scope "project", not ${grant.action} on "${grant.scope}". It has no agent tools to use other grants with.`,
    );
  }
}

/**
 * Defines a `kind: "code"` step: a plain function instead of an LLM
 * prompt. Produces the same callable step handle `defineStep()` does (so a
 * pipeline calls it the same way), but with no `prompt` and a live
 * `entrypoint.fn` reference attached instead — see `StepDefinitionSpec`'s
 * own doc comment for what happens to it during collection. Export it by
 * name: the worker re-imports the file and finds the step by `key`.
 *
 * @example
 * ```ts
 * import { defineCodeStep } from "@scarn/sdk";
 * import { z } from "zod";
 *
 * export const countWords = defineCodeStep({
 *   key: "count-words",
 *   name: "Count words",
 *   inputSchema: z.object({ text: z.string() }),
 *   resultSchema: z.object({ words: z.number() }),
 *   errors: ["EmptyText"],
 *   fn: (input, context) => {
 *     const words = input.text.split(/\s+/).filter(Boolean).length;
 *     if (words === 0) context.fail("EmptyText", "Nothing to count.");
 *     return { words };
 *   },
 * });
 * ```
 *
 * @throws {AuthoringError} When the config misuses the builder. Codes
 * include `STEP_FIELD_UNSUPPORTED` (`mcpServers`/`mcps`),
 * `STEP_GRANT_REQUESTS_UNSUPPORTED` (`Features.grantRequests()`),
 * `STEP_GRANT_UNSUPPORTED` (a work item grant not on `project`),
 * `STEP_GRANT_DUPLICATE`, `STEP_RUNTIME_UNSUPPORTED` (an environment
 * handle whose runtime is `Runtime.host()` or `Runtime.image()`),
 * `STEP_ERROR_NAME_EMPTY` / `STEP_ERROR_NAME_DUPLICATE`,
 * `STEP_RETRY_INVALID` / `STEP_RETRY_ERROR_UNKNOWN`,
 * `STEP_CONCURRENCY_INVALID` / `STEP_CONCURRENCY_GROUP_DUPLICATE`,
 * `STEP_LOGS_INVALID`, `STEP_REPO_INVALID` /
 * `STEP_REPO_BASE_BRANCH_INVALID` / `STEP_REPO_COMMIT_INVALID`,
 * `STEP_FILES_GRANT_MISSING`,
 * `STEP_CONNECTOR_INVALID` (and the mounted connector's own `CONNECTOR_*`
 * codes), `ENV_SECRET_STATIC` / `ENV_HEADER_ONLY` for `environment.vars`,
 * and the `ENVIRONMENT_*` codes for a misused `environment`.
 */
export function defineCodeStep<
  TInput extends ZodType = ZodType,
  TResult extends ZodType = ZodType,
  const TFeatures extends ReadonlyArray<CodeStepFeature> = never[],
  const TErrors extends string = never,
  TEnv extends EnvRecord = EnvRecord,
  TNamed extends NamedStepEnvironment | undefined = undefined,
  TConnectors extends CodeStepConnectors = Record<never, never>,
>(
  config: Omit<
    DefineCodeStepInput<
      TInput,
      TResult,
      TFeatures,
      TEnv,
      TNamed,
      TConnectors,
      TErrors
    >,
    "retry"
  > & {
    retry?: readonly {
      on: readonly (BuiltInError | TErrors)[];
      maxAttempts: number;
    }[];
  },
): StepHandle<
  TInput["_output"],
  EffectiveResult<TResult["_output"], TFeatures>,
  TErrors
> {
  assertNoLegacyMcpFields(config);
  const features = (config.features ?? []) as CodeStepFeature[];
  if (hasGrantRequests(features)) {
    throw new AuthoringError(
      "STEP_GRANT_REQUESTS_UNSUPPORTED",
      `Step "${config.key}": Features.grantRequests() is for agent steps only. A code step has no agent to ask for grants; attach the grants it needs with Features.workItems.* instead.`,
    );
  }
  const grants = collectGrants(config.key, features);
  assertCodeStepGrants(config.key, grants);

  // Merge each feature's result extension into the base schema — same
  // approach as `defineStep()`, minus the prompt-append step (code steps
  // have no prompt).
  let effectiveResult: ZodType | undefined = config.resultSchema;
  for (const feature of features) {
    if (!feature._resultExtension) continue;
    effectiveResult = effectiveResult
      ? (effectiveResult as ZodObject<ZodRawShape>).extend(
          feature._resultExtension.shape,
        )
      : feature._resultExtension;
  }

  const environmentHandle = isEnvironmentHandle(config.environment)
    ? config.environment
    : undefined;
  if (environmentHandle?.content.runtime?.kind === "host") {
    throw new AuthoringError(
      "STEP_RUNTIME_UNSUPPORTED",
      `Step "${config.key}" environment "${environmentHandle.name}": a code step needs a container, but the environment's runtime is Runtime.host(). Use Runtime.managed.bun1() or Runtime.devcontainer().`,
    );
  }
  if (environmentHandle?.content.runtime?.kind === "image") {
    throw new AuthoringError(
      "STEP_RUNTIME_UNSUPPORTED",
      `Step "${config.key}" environment "${environmentHandle.name}": a code step needs a container the worker builds, but the environment's runtime is Runtime.image(). Use Runtime.managed.bun1() or Runtime.devcontainer().`,
    );
  }
  const inputSchemaJson = config.inputSchema
    ? schemaToJson(config.inputSchema)
    : null;
  const environment = compileEnvironment(config.environment, {
    stepKey: config.key,
    inputSchemaJson,
    defaultRuntime: Runtime.managed[DEFAULT_CODE_STEP_RUNTIME_ID](),
  });
  const repo = compileRepo(config.repo, { stepKey: config.key });
  assertRepoFitsEnvironment(
    repo,
    knownEnvironmentVars(config.environment, environment),
    { stepKey: config.key },
  );
  const mcpFields = mergeStepConnectors(config.key, {
    connectors: config.connectors,
    healthChecks: null,
    envJson: null,
  });
  const concurrency = compileStepConcurrency(config.key, config.concurrency);

  const spec: StepDefinitionSpec = {
    key: config.key,
    name: config.name,
    description: config.description ?? null,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- recorded so push can warn
    ...(config.version !== undefined ? { version: config.version } : {}),
    kind: "code",
    status: config.status ?? "active",
    environment,
    prompt: null,
    inputSchemaJson,
    resultSchemaJson: effectiveResult ? schemaToJson(effectiveResult) : null,
    opencodeMcpJson: mcpFields.opencodeMcpJson,
    healthChecksJson: mcpFields.healthChecksJson,
    ...(repo !== undefined ? { repo } : {}),
    errors: compileStepErrors(config.key, config.errors),
    retryJson: compileStepRetry(config.key, config.retry, config.errors ?? []),
    ...concurrency.fields,
    ...compileStepLogs(config.key, config.logs),
    ...(grants.length > 0 ? { grants } : {}),
    ...saveOutputsField(config.key, features, grants),
    entrypoint: {
      fn: entrypointFn(config.fn, config.connectors, grants),
    },
  };

  return toStepHandle(spec, {
    environmentHandle,
    concurrencyGroupHandles: concurrency.handles,
    connectors: Object.values(config.connectors ?? {}),
  }) as StepHandle<
    TInput["_output"],
    EffectiveResult<TResult["_output"], TFeatures>,
    TErrors
  >;
}
