/**
 * Executes a `kind: "code"` step definition's entrypoint — a plain function
 * living in the target repo's own checkout — instead of prompting an AI
 * agent.
 *
 * Mechanism (bind-mount trick, avoids streaming code over `docker exec`
 * stdin): a small runner script + the step's input JSON are written directly
 * to the HOST workspace path (`environment.workspacePath`) with plain
 * `fs.writeFile` — no docker needed for the write itself, since the workspace
 * is bind-mounted into the devcontainer and the same files are instantly
 * visible inside the container at the equivalent path under
 * `environment.workspaceFolder`. The runner is then executed either via
 * `docker exec <runtimeContainerId> sh -lc "..."` (workspace mode) or
 * directly via a host shell (`no_workspace` mode, where `workspaceFolder`
 * equals `workspacePath` and there is no container).
 *
 * The runner lives beside the step's module (`.code-step-runner-<uuid>.mjs`
 * in `dirname(sourceFile)`) so its bare `@scarn/sdk/code-step-lookup` import
 * resolves the way the module's own imports do; the input JSON stays in
 * `.scarn/tmp/`. The runner is removed afterwards, and stale ones left by a
 * crash are swept before each write, so a later commit cannot pick one up.
 *
 * The runner script dynamically `import()`s the entrypoint module, finds the
 * code step by key (see `code-step-runner-script.ts`), calls it with the
 * step's input and `{ artifactsDir, fail, run }` (`artifactsDir` is the
 * runner-visible `.scarn/step-artifacts` folder), and writes the result to
 * `.scarn/step-findings-submission.json` in the exact shape the OpenCode
 * plugin's `scarn-submit-step-findings` tool already writes (see
 * `buildFindingsSubmissionPath` / `process-project-work-findings.ts`, reused
 * here verbatim) — the downstream `tryPersistAgentFindings` path needs zero
 * changes, since it is already agnostic to how `resultJson` was produced.
 *
 * When `fn` throws a `StepError`, the runner also writes
 * `.scarn/tmp/code-step-error-<id>.json`; see `codeStepFailure`.
 *
 * A package entrypoint (`{ kind: "package" }`) doesn't use the checkout: the
 * worker's library cache installs and checks the package first, then the
 * runner (in `.scarn/tmp/`, since it imports no SDK) imports the module from
 * the cache and calls the factory. A run on the host imports from the cache
 * folder itself; a run in a container gets a copy of that folder under
 * `.scarn/library-cache/`, removed afterwards, since only the workspace is
 * mounted.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildStepArtifactsDir } from "@scarn/opencode-plugin";
import type { PackageEntrypoint } from "@scarn/shared-core/steps";
import { createUuidV7 } from "../../../common/contracts/uuid-v7";
import { checkInstalledSdkVersion } from "../../../pipelines/pipeline-definitions/infra/check-installed-sdk-version";
import {
  createLibraryCache,
  type LibraryCache,
} from "../../library-cache/library-cache";
import { CODE_STEP_RUNNER_SCRIPT_SOURCE } from "./code-step-runner-script";
import { codeStepFailure } from "./named-step-error";
import { buildFindingsSubmissionPath } from "./process-project-work-findings";
import { shQuote } from "./process-project-work-monitor-helpers";
import {
  defaultRunCodeStepCommand,
  type OnCodeStepOutputLine,
  type RunCodeStepCommand,
} from "./run-code-step-command";
import type {
  CodeTaskEntrypoint,
  TaskRunLocation,
} from "../contracts/task-run-contracts";

/** Relative (POSIX) location under the workspace root for the step's input file. */
const CODE_STEP_TMP_RELATIVE_DIR = ".scarn/tmp";

const CODE_STEP_RUNNER_PREFIX = ".code-step-runner-";
const CODE_STEP_RUNNER_SUFFIX = ".mjs";

export {
  defaultRunCodeStepCommand,
  type OnCodeStepOutputLine,
  type RunCodeStepCommand,
  type RunCodeStepCommandResult,
} from "./run-code-step-command";

export type CodeStepRuntime = "bun" | "node";

export type CodeStepEntrypoint = CodeTaskEntrypoint;

/** Workspace-relative folder where a container run's copy of a cached package lives. */
export const LIBRARY_CACHE_WORKSPACE_RELATIVE_DIR = ".scarn/library-cache";

/** `context.run` as the step sees it: an older server sends no location at all. */
type CodeStepRunContext = {
  [Field in keyof TaskRunLocation]: TaskRunLocation[Field] | null;
};

const UNKNOWN_RUN: CodeStepRunContext = {
  taskId: null,
  pipelineRunId: null,
  nodeId: null,
  taskRunUrl: null,
};

export type ExecuteCodeStepInput = {
  environment: {
    /** Host filesystem path to the cloned workspace (bind-mount source). */
    workspacePath: string;
    /**
     * The workspace root as seen by whatever process runs the code — the
     * in-container path for `workspace` mode, or the same value as
     * `workspacePath` for `no_workspace` mode (see module doc comment).
     */
    workspaceFolder: string;
    /** `null` for `no_workspace` runs (no container; run directly on host). */
    runtimeContainerId: string | null;
  };
  entrypointJson: CodeStepEntrypoint;
  /** The step definition's key, which the runner looks up in the module. */
  stepKey: string;
  /** The error names the step declares, besides the built-in ones. */
  declaredErrors: readonly string[];
  inputJson: unknown;
  /** The step's `context.run`; every field is null when omitted. */
  run?: TaskRunLocation | undefined;
  /**
   * The runtime a managed step's image provides, invoked directly. Omitted for
   * a step in the project's own devcontainer, where bun, then node, is
   * whichever the container has on `PATH`.
   */
  runtime?: CodeStepRuntime | undefined;
  /**
   * The step's resolved environment variables (`resolveStepEnv`), visible to
   * the entrypoint through `process.env`. May carry secrets: they travel only
   * in the child process's environment and never enter `shellCommand`.
   */
  stepEnv?: Readonly<Record<string, string>> | undefined;
};

/**
 * Always starts in the workspace folder: `docker exec` and a host shell both
 * begin in whatever directory the image or worker happens to use, which made
 * relative paths in a step function behave differently per environment.
 *
 * A managed step names its runtime, so it is invoked directly. Any other step
 * prefers bun when present and falls back to node. See
 * CODE_STEP_RUNNER_SCRIPT_SOURCE's doc comment for why.
 */
function buildRunnerInvocationScript(input: {
  workspaceFolder: string;
  runtime: CodeStepRuntime | undefined;
  runnerScriptPath: string;
  entrypointPath: string;
  stepKey: string;
  inputFilePath: string;
  findingsFilePath: string;
  artifactsDir: string;
  errorFilePath: string;
  factoryFilePath: string | null;
}): string {
  const runnerArgs = [
    shQuote(input.runnerScriptPath),
    shQuote(input.entrypointPath),
    shQuote(input.stepKey),
    shQuote(input.inputFilePath),
    shQuote(input.findingsFilePath),
    shQuote(input.artifactsDir),
    shQuote(input.errorFilePath),
    ...(input.factoryFilePath ? [shQuote(input.factoryFilePath)] : []),
  ].join(" ");
  const enterWorkspace = `cd ${shQuote(input.workspaceFolder)} &&`;

  if (input.runtime) {
    const invocation =
      input.runtime === "bun" ? `bun run ${runnerArgs}` : `node ${runnerArgs}`;
    return `${enterWorkspace} ${invocation}`;
  }

  return [
    enterWorkspace,
    "if command -v bun >/dev/null 2>&1; then",
    `bun run ${runnerArgs};`,
    "elif command -v node >/dev/null 2>&1; then",
    `node ${runnerArgs};`,
    "else",
    'echo "scarn code-step runner: neither bun nor node found in PATH" 1>&2; exit 1;',
    "fi",
  ].join(" ");
}

/**
 * Resolves a workspace-relative path to a host path, refusing one that leaves
 * the workspace: the runner is written and swept at this location.
 */
function resolveInsideWorkspace(
  workspacePath: string,
  relativePath: string,
): string {
  const resolved = path.resolve(workspacePath, relativePath);
  const relative = path.relative(path.resolve(workspacePath), resolved);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `Code step source file "${relativePath}" resolves outside the workspace`,
    );
  }
  return resolved;
}

/**
 * Deletes `.code-step-runner-*.mjs` files a crashed run left in `directory`,
 * so a later step cannot commit one with its work. Workspaces are per step
 * execution, so this cannot race a live runner.
 */
async function removeStaleRunners(directory: string): Promise<void> {
  const entries = await readdir(directory);
  await Promise.allSettled(
    entries
      .filter(
        (name) =>
          name.startsWith(CODE_STEP_RUNNER_PREFIX) &&
          name.endsWith(CODE_STEP_RUNNER_SUFFIX),
      )
      .map((name) => rm(path.join(directory, name), { force: true })),
  );
}

function describeEntrypoint(entrypoint: CodeStepEntrypoint): string {
  return "kind" in entrypoint
    ? `${entrypoint.package}@${entrypoint.resolvedVersion} ${entrypoint.module}#${entrypoint.factory}`
    : entrypoint.sourceFile;
}

/**
 * Installs a package entrypoint into the library cache and makes its module
 * visible to the runner: the cache folder itself on the host, or a copy of it
 * in the workspace for a container run (`hostCopyDir`, removed afterwards).
 */
async function placePackageModule(input: {
  entrypoint: PackageEntrypoint;
  environment: ExecuteCodeStepInput["environment"];
  tmpId: string;
  libraryCache: LibraryCache;
}): Promise<{ runnerVisibleModulePath: string; hostCopyDir: string | null }> {
  const installed = await input.libraryCache.install(input.entrypoint);
  checkInstalledSdkVersion({
    fromDir: path.dirname(installed.modulePath),
    stopAt: installed.dir,
  });
  if (input.environment.runtimeContainerId === null) {
    return { runnerVisibleModulePath: installed.modulePath, hostCopyDir: null };
  }
  const relativeCopyDir = path.posix.join(
    LIBRARY_CACHE_WORKSPACE_RELATIVE_DIR,
    input.tmpId,
  );
  const hostCopyDir = path.join(
    input.environment.workspacePath,
    relativeCopyDir,
  );
  await cp(installed.dir, hostCopyDir, { recursive: true });
  const moduleInCache = path
    .relative(installed.dir, installed.modulePath)
    .split(path.sep)
    .join(path.posix.sep);
  return {
    runnerVisibleModulePath: path.posix.join(
      input.environment.workspaceFolder,
      relativeCopyDir,
      moduleInCache,
    ),
    hostCopyDir,
  };
}

/**
 * Runs a `kind: "code"` step's entrypoint against the resolved runtime
 * environment and writes its result to the findings-submission file. Throws
 * with a clear message on any failure (missing export, thrown error, command
 * dispatch failure, etc.) so the caller (`process-claimed-task-run.ts`)
 * surfaces a real error instead of silently producing no findings. A thrown
 * `StepError` the step may fail with becomes a `NamedStepError`; `onLog`
 * hears why one with any other name was reported as a plain failure.
 */
export async function executeCodeStep(
  input: ExecuteCodeStepInput,
  deps: {
    runCommand?: RunCodeStepCommand;
    onLog?: (message: string, details: Record<string, unknown>) => void;
    /** Receives the step's raw output; the caller masks secrets in it. */
    onOutputLine?: OnCodeStepOutputLine | undefined;
    /** Installs package entrypoints; defaults to `~/.scarn/library-cache`. */
    libraryCache?: LibraryCache;
  } = {},
): Promise<void> {
  const runCommand = deps.runCommand ?? defaultRunCodeStepCommand;
  const tmpId = createUuidV7();
  const entrypoint = input.entrypointJson;
  const packageModule =
    "kind" in entrypoint
      ? await placePackageModule({
          entrypoint,
          environment: input.environment,
          tmpId,
          libraryCache: deps.libraryCache ?? createLibraryCache(),
        })
      : null;
  if (!("kind" in entrypoint)) {
    checkInstalledSdkVersion({
      fromDir: path.join(
        input.environment.workspacePath,
        path.dirname(entrypoint.sourceFile),
      ),
      stopAt: input.environment.workspacePath,
    });
  }

  const relativeRunnerDir =
    "kind" in entrypoint
      ? CODE_STEP_TMP_RELATIVE_DIR
      : path.posix.dirname(entrypoint.sourceFile);
  const relativeRunnerScriptPath = path.posix.join(
    relativeRunnerDir,
    `${CODE_STEP_RUNNER_PREFIX}${tmpId}${CODE_STEP_RUNNER_SUFFIX}`,
  );
  const relativeInputFilePath = path.posix.join(
    CODE_STEP_TMP_RELATIVE_DIR,
    `code-step-input-${tmpId}.json`,
  );
  const relativeErrorFilePath = path.posix.join(
    CODE_STEP_TMP_RELATIVE_DIR,
    `code-step-error-${tmpId}.json`,
  );

  const hostRunnerScriptPath = resolveInsideWorkspace(
    input.environment.workspacePath,
    relativeRunnerScriptPath,
  );
  const hostInputFilePath = path.join(
    input.environment.workspacePath,
    relativeInputFilePath,
  );
  const hostErrorFilePath = path.join(
    input.environment.workspacePath,
    relativeErrorFilePath,
  );

  const runnerVisibleRunnerScriptPath = path.posix.join(
    input.environment.workspaceFolder,
    relativeRunnerScriptPath,
  );
  const runnerVisibleInputFilePath = path.posix.join(
    input.environment.workspaceFolder,
    relativeInputFilePath,
  );
  const runnerVisibleErrorFilePath = path.posix.join(
    input.environment.workspaceFolder,
    relativeErrorFilePath,
  );
  const relativeFactoryFilePath = path.posix.join(
    CODE_STEP_TMP_RELATIVE_DIR,
    `code-step-factory-${tmpId}.json`,
  );
  const hostFactoryFilePath = path.join(
    input.environment.workspacePath,
    relativeFactoryFilePath,
  );
  const runnerVisibleEntrypointPath =
    "kind" in entrypoint
      ? (packageModule?.runnerVisibleModulePath ?? "")
      : path.posix.join(
          input.environment.workspaceFolder,
          entrypoint.sourceFile,
        );
  // Reuses `buildFindingsSubmissionPath` verbatim (same convention
  // `process-project-work-findings.ts` already validates/posts), rooted at
  // the runner-visible workspace folder rather than the host workspace path.
  const runnerVisibleFindingsPath = buildFindingsSubmissionPath(
    input.environment.workspaceFolder,
  );
  const runnerVisibleArtifactsDir = buildStepArtifactsDir(
    input.environment.workspaceFolder,
  );

  try {
    await mkdir(path.dirname(hostRunnerScriptPath), { recursive: true });
    await removeStaleRunners(path.dirname(hostRunnerScriptPath));
    await writeFile(
      hostRunnerScriptPath,
      CODE_STEP_RUNNER_SCRIPT_SOURCE,
      "utf8",
    );
    await mkdir(path.dirname(hostInputFilePath), { recursive: true });
    await writeFile(
      hostInputFilePath,
      JSON.stringify({
        inputJson: input.inputJson ?? null,
        run: input.run ?? UNKNOWN_RUN,
      }),
      "utf8",
    );
    if ("kind" in entrypoint) {
      await writeFile(
        hostFactoryFilePath,
        JSON.stringify({
          factory: entrypoint.factory,
          options: entrypoint.options,
        }),
        "utf8",
      );
    }

    const shellCommand = buildRunnerInvocationScript({
      workspaceFolder: input.environment.workspaceFolder,
      runtime: input.runtime,
      runnerScriptPath: runnerVisibleRunnerScriptPath,
      entrypointPath: runnerVisibleEntrypointPath,
      stepKey: input.stepKey,
      inputFilePath: runnerVisibleInputFilePath,
      findingsFilePath: runnerVisibleFindingsPath,
      artifactsDir: runnerVisibleArtifactsDir,
      errorFilePath: runnerVisibleErrorFilePath,
      factoryFilePath:
        "kind" in entrypoint
          ? path.posix.join(
              input.environment.workspaceFolder,
              relativeFactoryFilePath,
            )
          : null,
    });

    const result = await runCommand({
      runtimeContainerId: input.environment.runtimeContainerId,
      shellCommand,
      env: input.stepEnv,
      onOutputLine: deps.onOutputLine,
    });

    if (result.exitCode !== 0) {
      const details = [result.stderr.trim(), result.stdout.trim()]
        .filter((text) => text.length > 0)
        .join("\n");
      throw codeStepFailure({
        message:
          `Code task failed (exit code ${String(result.exitCode)}) ` +
          `for ${describeEntrypoint(entrypoint)} (step "${input.stepKey}")` +
          (details ? `: ${details}` : ""),
        errorFileText: await readFile(hostErrorFilePath, "utf8").catch(
          () => null,
        ),
        declaredErrors: input.declaredErrors,
        stepKey: input.stepKey,
        onLog: deps.onLog,
      });
    }
  } finally {
    await Promise.allSettled([
      rm(hostRunnerScriptPath, { force: true }),
      rm(hostInputFilePath, { force: true }),
      rm(hostErrorFilePath, { force: true }),
      rm(hostFactoryFilePath, { force: true }),
      ...(packageModule?.hostCopyDir
        ? [rm(packageModule.hostCopyDir, { recursive: true, force: true })]
        : []),
    ]);
  }
}
