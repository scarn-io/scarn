/**
 * The compiled step definition (`StepDefinitionSpec`) that `defineStep`,
 * `defineCodeStep` and `defineMcpToolStep` build and push sends, plus the
 * settings types it carries.
 */
import type {
  HealthCheck,
  McpServer,
  RepoConfigInput,
} from "../generated/types.gen";
import type { ConcurrencyGroupHandle } from "../concurrency-groups/define-concurrency-group";
import type { JsonSchema } from "../json";
import type { ArgsTemplate } from "./args-template";
import type { CodeStepRun } from "./code-step-run";
import type { SaveOutputsRule } from "./files-features";
import type { CompiledEnvironment } from "./runtime";
import type { StepErrorOptions } from "./step-error";
import type { Grant } from "./step-features";

/** A step's MCP servers (`opencodeMcpJson`), keyed as the step mounts them. */
export type OpenCodeMcpServers = Record<string, McpServer>;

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
  healthChecksJson: HealthCheck[] | null;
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
   * `defineCodeStep()`: the step's `fn`, wrapped to add `connectors` to its context
   * when the step mounts connectors. The runner supplies `artifactsDir`, `fail` and
   * `run`.
   * Code-step discovery (`findCodeStepInModule`) reads it to
   * find the function to run. `collect-definitions.ts` strips it from the
   * copy it pushes, since a function cannot be serialized into the push
   * request; the original spec keeps it.
   */
  // A live function reference, deliberately untyped at this boundary — its
  // real input/result types live on the `StepHandle` `defineCodeStep()` returns,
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
        /** Absent from a worker older than this SDK. */
        run?: CodeStepRun;
      },
    ) => unknown;
  };
  /** `kind === "code"` only, present after `collect-definitions.ts` has run. */
  entrypointJson?: StepDefinitionEntrypointJson | null;
  /** `kind === "mcp_tool"` only: the one tool the step calls. */
  toolCall?: McpToolCallSpec;
};
