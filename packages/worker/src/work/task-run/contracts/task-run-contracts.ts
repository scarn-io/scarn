import type { Grant } from "@scarn/sdk/steps";
import type { ResolvedEnvironmentRef } from "@scarn/shared-core/environment";
import type {
  HealthCheck,
  OpenCodeMcpServers,
  PackageEntrypoint,
  RepoConfig,
} from "@scarn/shared-core/steps";

/** A code Task's entrypoint: a source file in the checkout, or a package factory. */
export type CodeTaskEntrypoint = { sourceFile: string } | PackageEntrypoint;

export type TaskRunStatus =
  | "pending"
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "timeout"
  | "abandoned"
  | "cancelled"
  | "skipped"
  | "yielded";

/**
 * Mirrors the server's Task kind. The worker does not depend on
 * `@scarn/core`; `task-kind-drift.test.ts` pins this union to the SDK's
 * generated API types so the two cannot drift.
 */
export type TaskKind = "agent" | "code" | "mcp_tool";

/**
 * The one MCP tool call an `mcp_tool` task makes, with no LLM: render
 * `argsTemplate` against the task input and call `tool` on `server`.
 * `toolSchemas` are the tool's schemas as the SDK captured them at authoring
 * time. `task-kind-drift.test.ts` pins this to the SDK's generated API types.
 */
export type TaskToolCall = {
  server: string;
  tool: string;
  argsTemplate: unknown;
  toolSchemas: {
    input: Record<string, unknown> | boolean;
    output: Record<string, unknown> | boolean | null;
  };
};

export type TaskRunContract = {
  id: string;
  status: TaskRunStatus;
};

/**
 * Why the server says a run lost the authority of a managed connection its
 * launch pinned.
 */
export type ManagedAuthorityLossReason =
  "disconnected" | "replaced" | "reconnect_required" | "operation_unknown";

/** A heartbeat's `managedAuthority`: `ok`, or the reason the run lost it. */
export type ManagedAuthorityStatus =
  "ok" | { lost: ManagedAuthorityLossReason };

/**
 * Where a run is in the web app. `task-kind-drift.test.ts` pins this to the
 * SDK's generated API types.
 */
export type TaskRunLocation = {
  /**
   * The Task, which its retries and continuations share; the context's
   * `task.id` is this run (attempt) of it.
   */
  taskId: string;
  /** The pipeline run whose step this is; null for a standalone Task. */
  pipelineRunId: string | null;
  /** The step's node in the pipeline graph; null for a standalone Task. */
  nodeId: string | null;
  /** The absolute URL of the web page showing the run; null when the server can't build one. */
  taskRunUrl: string | null;
};

export type TaskRunWorkerContextContract = {
  projectId: string;
  /** The project's `<ownerUsername>/<slug>` web path; null without an owner username. */
  projectPath?: string | null;
  /** Absent from a server older than this worker. */
  run?: TaskRunLocation;
  gitUrl: string;
  /**
   * The previous step's work branch that this (later) step must be created off
   * of, handed down by the server. Null for the first step, which is created
   * off the repo-local configured base branch or the cloned default.
   */
  baseWorkBranch?: string | null;
  /**
   * The full commit this run checks out, pinned the first time a chat ran.
   * Null until pinned, and for runs that don't pin.
   */
  baseCommit?: string | null;
  projectOpencodeConfig: {
    relativePath: string;
    present: boolean;
    commands: Array<{
      name: string;
      description: string;
      run: string;
      cwd: string | null;
    }>;
    services: Array<{
      name: string;
      description: string;
      run: string;
      cwd: string | null;
      dependsOn: Array<string>;
      expose: {
        targetPort: number;
        protocol: "tcp" | "http";
      };
    }>;
  };
  task: {
    id: string;
    status: TaskRunStatus;
    /**
     * `code` tasks are plain functions instead of LLM prompts: the worker
     * skips prompt rendering/health-check-harness/`promptAsync` entirely and
     * instead resolves + imports `entrypointJson` against the target repo's
     * checkout (see `execute-code-step.ts`).
     */
    kind: TaskKind;
    key: string;
    name: string;
    inputJson: unknown;
    executionTimeoutSeconds: number | null;
    /** Null only for `kind === "code"` tasks (see `entrypointJson`). */
    prompt: string | null;
    /**
     * `kind === "code"` only. The module holding the step, found there by
     * `key`, or a package factory the worker runs from its library cache.
     */
    entrypointJson: CodeTaskEntrypoint | null;
    /** `kind === "mcp_tool"` only; null for every other kind. */
    toolCall: TaskToolCall | null;
    resultSchemaJson: Record<string, unknown> | null;
    /**
     * The error names the Task's step declares, besides the built-in ones: a
     * code step's thrown `StepError` may use only these or a built-in name.
     */
    declaredErrors: string[];
    /** How many more turns the agent may hand to a person; null outside a pipeline run. */
    turnsRemaining?: number | null;
    /** Whether the agent may ask a person for more grants when it hands over. */
    grantRequests?: boolean;
    workItemId?: string;
    /** A chat's (repo conversation's) conversation; null for any other Task. */
    conversationId?: string | null;
    /** Whether the worker saves the agent session when the attempt completes, not only when it yields. */
    savesSession?: boolean;
    /** What the agent's work item tools may do, and to which work items. */
    grants: Grant[];
  };
  /**
   * The run's access to the project's own repo. `write`: the Task holds the
   * repo grant, so a chat's container may push (ADR 0031). Absent from a
   * server older than this worker; then no chat pushes from its container.
   * `appCovered`: the project's GitHub App can issue the run's git
   * credentials, so the `auto` credential source uses `project`; absent
   * (an older server) means false.
   */
  repo?: { write: boolean; appCovered?: boolean };
  runtime: {
    /**
     * Where the task runs. Null uses the repository's default runtime.
     * Every runtime has a repository checkout; host has no container.
     */
    environment: ResolvedEnvironmentRef;
    /**
     * The resolved repository access (see `Repo` in the SDK). Never null: the
     * server resolves the runtime's default when a definition is written.
     * Every runtime supports `readOnly` or `readWrite` and `gitCredentials`:
     * `"auto"` (the default) opens the git credential relay when this worker
     * offers git credentials; `"none"` leaves the container without them.
     */
    repo: RepoConfig;
    /**
     * The declared health checks (see `defineStep`'s `healthChecks` field).
     * `null`/empty means none — a real task run then skips the health-check
     * gate entirely (#120): no fake-AI harness starts, no synthetic provider
     * is registered, launch is unchanged.
     */
    healthChecksJson: HealthCheck[] | null;
    opencodeMcpJson: OpenCodeMcpServers | null;
  };
  agentPrompt: {
    sessionTitle: string;
    promptText: string;
    instructionsPlaceholder: string;
  };
  /**
   * Set when this Task is a steered rerun of a step: the worker writes the
   * previous run's transcript and findings to these workspace-relative paths
   * (never committed). Null or absent otherwise.
   */
  previousRun?: PreviousRunContract | null;
  /**
   * Set when this Task answers the question its previous Task asked and that
   * Task saved its agent session: where to download the export, and the
   * message to send into the restored session. Null or absent otherwise; the
   * worker then prompts from `agentPrompt`, as it does when the restore fails.
   */
  restoreSession?: RestoreSessionContract | null;
};

export type RestoreSessionContract = {
  downloadUrl: string;
  message: string;
};

export type PreviousRunContract = {
  taskRunId: string;
  status: TaskRunStatus;
  transcriptRelativePath: string;
  findingsRelativePath: string;
  findingsJson: unknown;
};
