/**
 * MCP tool steps (ADR 0014): `kind: "mcp_tool"` steps that call one tool on
 * one MCP server, with no LLM. A tool reference is one catalog entry bound to
 * a connector by its catalog or `.withTools(catalog)`; `toolRef.step(options?)`
 * builds the step, mounting the connector under its id.
 *
 * Without `args`, the step passes its input straight to the tool, so its
 * input schema is the tool's. With `args`, the step declares its own
 * `inputSchema` and `args` maps it onto the tool's arguments as an args
 * template. The result is the tool's `structuredContent` when the catalog
 * declares an output schema, else the MCP content result.
 */
import type { ZodType } from "zod";
import { MCP_TOOL_CONTENT_RESULT_SCHEMA } from "../contracts/pipeline-document/built-ins";
import type { JsonSchema } from "../contracts/pipeline-document/json";
import { NODE_ID_PATTERN } from "../contracts/pipeline-document/schema";
import { AuthoringError } from "../pipelines/errors";
import type { BuiltInError, McpToolContentResult } from "../pipelines/types";
import { isEnvironmentHandle } from "../environments/is-environment-handle";
import {
  resolveConnectorChecks,
  type Connector,
} from "../connectors/define-connector";
import type { McpTool } from "./mcp-tool-catalog";
import {
  assertArgsTemplateFitsEnvironment,
  compileArgsTemplate,
  type ArgsTemplate,
  type ArgsTemplateContext,
} from "./args-template";
import { compileConnectors } from "./compile-connectors";
import { schemaToJson } from "./json-schema";
import type { StepConcurrencySetting, StepDefinitionSpec } from "./define-step";
import type { EnvRecord, PromptEnvContext } from "./env";
import { hasGrantRequests, type AnyStepFeature } from "./step-features";
import {
  assertBaseBranchFitsEnvironment,
  compileRepo,
  type RepoField,
  type RepoSpec,
} from "./repo";
import {
  compileEnvironment,
  knownEnvironmentVars,
  Runtime,
  type DevcontainerRuntimeSpec,
  type InlineStepEnvironment,
  type ManagedRuntimeSpec,
  type NamedStepEnvironment,
} from "./runtime";
import {
  compileStepConcurrency,
  compileStepErrors,
  compileStepRetry,
  toStepHandle,
  type StepHandle,
} from "./step-handle";

/** The longest default key `<server>-<tool>` may produce. */
export const MCP_TOOL_STEP_DEFAULT_KEY_MAX_LENGTH = 64;

/** The args template of a pass-through step: the whole step input. */
const PASS_THROUGH_ARGS_TEMPLATE = "{{input}}";

/** What a tool step returns: the tool's output, or the MCP content result. */
export type McpToolStepResult<TTool extends McpTool> = [
  TTool["output"],
] extends [ZodType]
  ? Extract<TTool["output"], ZodType>["_output"]
  : McpToolContentResult;

/** The tool's arguments, as `args` must return them. */
export type McpToolArgs<TTool extends McpTool> = TTool["input"]["_input"];

type McpToolStepCommonOptions<
  TStepInput,
  TResult,
  TErrors extends string,
  TEnv extends EnvRecord,
  TNamed extends NamedStepEnvironment | undefined,
> = {
  /** Defaults to `<server>-<tool>` in kebab case, from the connector's id and the tool's name. */
  key?: string;
  /** Defaults to the tool's title, else the step key. */
  name?: string;
  /** Defaults to the tool's description. */
  description?: string | null;
  /**
   * @deprecated Ignored: the server numbers step versions. Push warns when
   * it is set; it will be removed in a later release.
   */
  version?: number;
  /**
   * A named environment, or an inline runtime and vars. With no `runtime`, a
   * `local` (stdio) server runs in `Runtime.devcontainer()`; a `remote`
   * server or one with a managed connection runs in
   * `Runtime.managed.bun1()`; any other `ref` runs in the devcontainer.
   */
  environment?: InlineStepEnvironment<TStepInput, TEnv> | TNamed;
  repo?: RepoField<
    TStepInput,
    TResult,
    RepoSpec,
    PromptEnvContext<TEnv, TNamed>
  >;
  status?: "draft" | "active";
  /** As `defineCodeStep()`'s `errors`. */
  errors?: readonly TErrors[];
  /** As `defineCodeStep()`'s `retry`. */
  retry?: readonly {
    on: readonly (BuiltInError | TErrors)[];
    maxAttempts: number;
  }[];
  /**
   * As `defineCodeStep()`'s `concurrency`: an inline limit, a
   * `defineConcurrencyGroup` handle, or an array of at most one limit and
   * two handles; a Task starts only when every group has room.
   */
  concurrency?: StepConcurrencySetting;
};

/** A pass-through step: its input is the tool's arguments. */
export type McpToolPassThroughStepOptions<
  TTool extends McpTool,
  TErrors extends string,
  TEnv extends EnvRecord,
  TNamed extends NamedStepEnvironment | undefined,
> = McpToolStepCommonOptions<
  TTool["input"]["_output"],
  McpToolStepResult<TTool>,
  TErrors,
  TEnv,
  TNamed
> & {
  inputSchema?: undefined;
  args?: undefined;
};

/** An adapted step: its own input, mapped onto the tool's arguments by `args`. */
export type McpToolAdaptedStepOptions<
  TTool extends McpTool,
  TInput extends ZodType,
  TErrors extends string,
  TEnv extends EnvRecord,
  TNamed extends NamedStepEnvironment | undefined,
> = McpToolStepCommonOptions<
  TInput["_output"],
  McpToolStepResult<TTool>,
  TErrors,
  TEnv,
  TNamed
> & {
  /** The step's own input; `z.object({})` when it takes none. */
  inputSchema: TInput;
  /**
   * Builds the tool's arguments. It runs once, at define time, against token
   * proxies for `input` and the environment's non-secret `env`, so it may
   * place values but not transform them.
   */
  args: (
    context: ArgsTemplateContext<
      TInput["_output"],
      PromptEnvContext<TEnv, TNamed>
    >,
  ) => McpToolArgs<TTool>;
};

/** One catalog entry bound to a connector. */
export interface McpToolRef<TTool extends McpTool = McpTool> {
  readonly kind: "mcpToolRef";
  /** The tool's key in the catalog. */
  readonly catalogKey: string;
  readonly tool: TTool;
  /** The connector the tool belongs to. */
  readonly handle: Connector;
  step<
    const TErrors extends string = never,
    TEnv extends EnvRecord = EnvRecord,
    TNamed extends NamedStepEnvironment | undefined = undefined,
  >(
    options?: McpToolPassThroughStepOptions<TTool, TErrors, TEnv, TNamed>,
  ): StepHandle<TTool["input"]["_output"], McpToolStepResult<TTool>, TErrors>;
  step<
    TInput extends ZodType,
    const TErrors extends string = never,
    TEnv extends EnvRecord = EnvRecord,
    TNamed extends NamedStepEnvironment | undefined = undefined,
  >(
    options: McpToolAdaptedStepOptions<TTool, TInput, TErrors, TEnv, TNamed>,
  ): StepHandle<TInput["_output"], McpToolStepResult<TTool>, TErrors>;
}

/** The `tools` record of a connector with a catalog. */
export type McpToolRefs<TTools extends Record<string, McpTool>> = {
  readonly [K in keyof TTools]: McpToolRef<TTools[K]>;
};

type AnyMcpToolStepOptions = McpToolStepCommonOptions<
  unknown,
  unknown,
  string,
  EnvRecord,
  NamedStepEnvironment | undefined
> & {
  inputSchema?: ZodType;
  args?: (context: ArgsTemplateContext<unknown, unknown>) => unknown;
};

/** A tool reference owned by `connector`. */
export function createMcpToolRef<TTool extends McpTool>(
  connector: Connector,
  catalogKey: string,
  tool: TTool,
): McpToolRef<TTool> {
  const ref = {
    kind: "mcpToolRef",
    catalogKey,
    tool,
    handle: connector,
    step: (options: AnyMcpToolStepOptions = {}) =>
      defineMcpToolStep(connector, tool, options),
  };
  return Object.freeze(ref) as unknown as McpToolRef<TTool>;
}

function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * `<server>-<tool>` in kebab case. Throws when the result is still not a
 * valid step key or is longer than `MCP_TOOL_STEP_DEFAULT_KEY_MAX_LENGTH`.
 */
export function defaultMcpToolStepKey(server: string, tool: string): string {
  const key = toKebabCase(`${server}-${tool}`);
  const ask = `Pass one with .step({ key: "…" }).`;
  if (!NODE_ID_PATTERN.test(key)) {
    throw new AuthoringError(
      "STEP_KEY_INVALID",
      `MCP tool step for "${server}" tool "${tool}": the default key "${key}" is not a valid step key. ${ask}`,
    );
  }
  if (key.length > MCP_TOOL_STEP_DEFAULT_KEY_MAX_LENGTH) {
    throw new AuthoringError(
      "STEP_KEY_TOO_LONG",
      `MCP tool step for "${server}" tool "${tool}": the default key "${key}" is longer than ${String(MCP_TOOL_STEP_DEFAULT_KEY_MAX_LENGTH)} characters. ${ask}`,
    );
  }
  return key;
}

/**
 * The runtime a tool step gets when its environment names none: the
 * devcontainer for a stdio server (it needs the server's toolchain), the
 * managed Bun container for a remote or managed-connection server, and the
 * devcontainer for a `ref` whose transport isn't known at define time.
 */
export function defaultMcpToolStepRuntime(
  connector: Connector,
): ManagedRuntimeSpec | DevcontainerRuntimeSpec {
  switch (connector.backend?.type) {
    case "mcp-local":
      return Runtime.devcontainer();
    case "mcp-remote":
    case "http-api":
      return Runtime.managed.bun1();
    default:
      return Object.keys(connector.auth ?? {}).length > 0
        ? Runtime.managed.bun1()
        : Runtime.devcontainer();
  }
}

function assertNoHealthChecks(stepKey: string, connector: Connector): void {
  const enabled = resolveConnectorChecks(connector).filter(
    (check) => check.enabled,
  );
  if (enabled.length === 0) return;
  throw new AuthoringError(
    "STEP_CONNECTOR_CHECKS_UNSUPPORTED",
    `Step "${stepKey}": MCP tool steps run no health checks (connecting is the check), but connector "${connector.id}" has ${enabled.map((check) => `"${check.name}"`).join(", ")}. Call .disableAllChecks() on the connector before taking its tools.`,
  );
}

function assertSchemaOptions(
  stepKey: string,
  options: AnyMcpToolStepOptions,
): void {
  if (options.args === undefined && options.inputSchema !== undefined) {
    throw new AuthoringError(
      "STEP_INPUT_SCHEMA_NEEDS_ARGS",
      `Step "${stepKey}": inputSchema needs args. Without args the step's input is the tool's arguments, so its schema is the tool's; add args to map your own input onto them.`,
    );
  }
  if (options.args !== undefined && options.inputSchema === undefined) {
    throw new AuthoringError(
      "STEP_ARGS_NEED_INPUT_SCHEMA",
      `Step "${stepKey}": args needs an inputSchema for the step's own input (z.object({}) if it takes none).`,
    );
  }
}

/** Rejects `Features.grantRequests()` for JS callers the types don't reach. */
function assertNoGrantRequests(
  stepKey: string,
  options: AnyMcpToolStepOptions,
): void {
  const features: unknown = (options as { features?: unknown }).features;
  if (!Array.isArray(features)) return;
  if (!hasGrantRequests(features as AnyStepFeature[])) return;
  throw new AuthoringError(
    "STEP_GRANT_REQUESTS_UNSUPPORTED",
    `Step "${stepKey}": Features.grantRequests() is for agent steps only. An MCP tool step calls one tool and has no agent to ask for grants.`,
  );
}

function schemaObject(
  stepKey: string,
  which: "input" | "output",
  schema: JsonSchema,
): Record<string, unknown> {
  if (typeof schema !== "object") {
    throw new AuthoringError(
      "STEP_TOOL_SCHEMA_INVALID",
      `Step "${stepKey}": the tool's ${which} schema must be a JSON Schema object, not ${String(schema)}.`,
    );
  }
  return structuredClone(schema);
}

function defineMcpToolStep(
  connector: Connector,
  tool: McpTool,
  options: AnyMcpToolStepOptions,
): StepHandle {
  const server = connector.id;
  const key = options.key ?? defaultMcpToolStepKey(server, tool.name);
  assertSchemaOptions(key, options);
  assertNoGrantRequests(key, options);
  assertNoHealthChecks(key, connector);

  const environmentHandle = isEnvironmentHandle(options.environment)
    ? options.environment
    : undefined;
  const inputSchemaJson =
    options.inputSchema === undefined
      ? schemaObject(key, "input", tool.inputJsonSchema)
      : schemaToJson(options.inputSchema);
  const environment = compileEnvironment(options.environment, {
    stepKey: key,
    inputSchemaJson,
    defaultRuntime: defaultMcpToolStepRuntime(connector),
  });
  const knownVars = knownEnvironmentVars(options.environment, environment);
  const repo = compileRepo(options.repo, { stepKey: key });
  assertBaseBranchFitsEnvironment(repo, knownVars, { stepKey: key });

  const argsTemplate: ArgsTemplate =
    options.args === undefined
      ? PASS_THROUGH_ARGS_TEMPLATE
      : compileArgsTemplate(options.args, { stepKey: key });
  assertArgsTemplateFitsEnvironment(argsTemplate, knownVars, { stepKey: key });

  const compiled = compileConnectors({ [server]: connector }, key);
  const concurrency = compileStepConcurrency(key, options.concurrency);

  const spec: StepDefinitionSpec = {
    key,
    name: options.name ?? tool.title ?? key,
    description: options.description ?? tool.description,
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- recorded so push can warn
    ...(options.version !== undefined ? { version: options.version } : {}),
    kind: "mcp_tool",
    status: options.status ?? "active",
    environment,
    prompt: null,
    inputSchemaJson,
    resultSchemaJson: schemaObject(
      key,
      "output",
      tool.outputJsonSchema ?? MCP_TOOL_CONTENT_RESULT_SCHEMA,
    ),
    opencodeMcpJson: compiled.opencodeMcpJson,
    healthChecksJson: null,
    ...(repo !== undefined ? { repo } : {}),
    errors: compileStepErrors(key, options.errors),
    retryJson: compileStepRetry(key, options.retry, options.errors ?? []),
    ...concurrency.fields,
    toolCall: {
      server,
      tool: tool.name,
      argsTemplate,
      toolSchemas: {
        input: structuredClone(tool.inputJsonSchema),
        output:
          tool.outputJsonSchema === null
            ? null
            : structuredClone(tool.outputJsonSchema),
      },
    },
  };
  return toStepHandle(spec, {
    environmentHandle,
    concurrencyGroupHandles: concurrency.handles,
    connectors: [connector],
  });
}
