import type {
  RepoConfigInput,
  RepoGitCredentials,
  RepoWorkBranch,
} from "../generated/types.gen";
import {
  describeBaseBranchEnvProblem,
  findBaseBranchEnvProblems,
  type BaseBranchEnvVar,
} from "./base-branch-env";
import {
  createPromptInputProxy,
  type PromptInputProxy,
} from "./prompt-template";
import { AuthoringError } from "../pipelines/errors";

/**
 * Authoring helpers for a step's top-level `repo` option, and the
 * definition-time compilation that turns it into the `repo` wire field
 * (`RepoConfigInput`). The server checks the field's format at push.
 */

type GitCredentialsOpt = {
  /**
   * Defaults to `"auto"`: git inside the container gets credentials (for
   * private submodules or dependencies) through the worker's per-run
   * credential relay, when the worker has it enabled. The credential may be
   * able to push. `"none"` opts the step out.
   */
  readonly gitCredentials?: RepoGitCredentials;
};

type BranchOpts = {
  /**
   * The branch to start from, a single-line template: `{{input.…}}` and
   * `{{env.NAME}}` (a variable declared in the step's environment) tokens
   * only. Without tokens it must be a valid branch name. For a ticket key,
   * declare it in the step's `inputSchema` and use `{{input.…}}`. When set, it beats the previous step's work branch. Unset,
   * the step starts from the previous step's work branch, else the worker's
   * or project's base branch, else the remote's default branch.
   */
  readonly baseBranch?: string;
};

/** Clones and checks out the base branch; creates no branch, commits and pushes nothing. */
export type ReadOnlyRepoSpec = {
  readonly mode: "readOnly";
} & GitCredentialsOpt &
  BranchOpts;

export type ReadWriteRepoSpec = {
  readonly mode: "readWrite";
  /**
   * Commit message template; `{{input.…}}` and `{{result.…}}` tokens only,
   * one line, at most 500 characters. For a ticket key or title, declare it in
   * the step's `inputSchema` and use `{{input.…}}`. Defaults to `scarn: task <taskId>`.
   */
  readonly message?: string;
  /** Defaults to `"fail"`: a failed push fails the step. */
  readonly onPushFailure?: "fail" | "warn";
  /**
   * Defaults to `WorkBranch.create()`, a new `scarn/<key>-<id>` branch.
   * `WorkBranch.base()` commits onto the branch the step started from.
   */
  readonly workBranch?: RepoWorkBranch;
} & GitCredentialsOpt &
  BranchOpts;

/** Checks out exactly one commit, detached; creates no branch, commits and pushes nothing. */
export type CommitRepoSpec = {
  readonly mode: "commit";
  /**
   * The full commit SHA (40 or 64 lowercase hex characters), or a single-line
   * template that renders to one: `{{input.…}}` and `{{env.NAME}}` tokens only.
   */
  readonly sha: string;
} & GitCredentialsOpt;

export type RepoSpec = ReadOnlyRepoSpec | ReadWriteRepoSpec | CommitRepoSpec;

/** The default `env` of a repo function: any variable, as a token. */
export type RepoEnvDefault = PromptInputProxy<
  Record<string, string | undefined>
>;

/**
 * Runs once at definition time, against the same proxies `agentPrompt` and
 * `vars` use. `env` is typed as `agentPrompt`'s is (`PromptEnvContext`).
 */
export type RepoFn<
  TInput,
  TResult,
  TSpec extends RepoSpec,
  TEnv = RepoEnvDefault,
> = (context: {
  input: PromptInputProxy<TInput>;
  result: PromptInputProxy<TResult>;
  /** The step's environment variables, for `baseBranch` or `sha`: `{{env.NAME}}`. */
  env: TEnv;
}) => TSpec;

export type RepoField<
  TInput,
  TResult,
  TSpec extends RepoSpec,
  TEnv = RepoEnvDefault,
> = TSpec | RepoFn<TInput, TResult, TSpec, TEnv>;

export type ReadOnlyRepoOpts = Omit<ReadOnlyRepoSpec, "mode">;
export type ReadWriteRepoOpts = Omit<ReadWriteRepoSpec, "mode">;
export type CommitRepoOpts = Omit<CommitRepoSpec, "mode" | "sha">;

export const Repo = {
  /**
   * Clones and checks out the base branch, but creates no work branch, commits
   * nothing, pushes nothing and reports no `workBranch`. A policy, not a
   * sandbox: edits the agent makes stay in the workspace and are discarded.
   */
  readOnly(opts?: ReadOnlyRepoOpts): ReadOnlyRepoSpec {
    return { mode: "readOnly", ...opts };
  },

  /**
   * Creates a work branch, then commits and pushes it when the step succeeds.
   * This is the shared default for every runtime.
   */
  readWrite(opts?: ReadWriteRepoOpts): ReadWriteRepoSpec {
    return { mode: "readWrite", ...opts };
  },

  /**
   * Checks out exactly the commit `sha`, detached, whatever branch it is on.
   * Creates no work branch, commits nothing and pushes nothing. For a SHA from
   * the step's input: `repo: ({ input }) => Repo.commit(input.sha)`.
   */
  commit(sha: string, opts?: CommitRepoOpts): CommitRepoSpec {
    return { mode: "commit", sha, ...opts };
  },
} as const;

/** Which branch a `Repo.readWrite()` step commits to (its `workBranch`). */
export const WorkBranch = {
  /** A new `scarn/<key>-<id>` branch. The default. */
  create(): RepoWorkBranch {
    return { kind: "create" };
  },

  /**
   * The branch the step started from: the rendered `baseBranch`, else the
   * previous step's work branch. Pushed without force, so a moved origin fails
   * the push. Needs an explicit `baseBranch`; a worker, project or remote
   * default base is rejected at startup.
   */
  base(): RepoWorkBranch {
    return { kind: "base" };
  },
} as const;

export type CompileRepoContext = {
  /** Named in error messages. */
  readonly stepKey?: string;
};

/**
 * Runs the authored `repo` once (the function form against `input`, `result`
 * and `env` proxies) and returns the wire shape, or `undefined`
 * when the step declares no `repo`. Throws when its `mode` is not `readOnly`,
 * `readWrite` or `commit`; the server checks the rest of the format (e.g.
 * a `{{result.…}}` token in `baseBranch`) at push.
 */
export function compileRepo<TInput, TResult, TEnv = RepoEnvDefault>(
  repo: RepoField<TInput, TResult, RepoSpec, TEnv> | undefined,
  ctx: CompileRepoContext = {},
): RepoConfigInput | undefined {
  if (repo === undefined) return undefined;

  const spec =
    typeof repo === "function"
      ? repo({
          input: createPromptInputProxy<TInput>(["input"]),
          result: createPromptInputProxy<TResult>(["result"]),
          env: createPromptInputProxy(["env"]) as TEnv,
        })
      : repo;

  return toRepoConfigInput(spec, ctx);
}

function toRepoConfigInput(
  spec: RepoSpec,
  ctx: CompileRepoContext,
): RepoConfigInput {
  switch (spec.mode) {
    case "readWrite":
      return toReadWriteConfig(spec);
    case "readOnly":
      return {
        mode: "readOnly",
        ...gitCredentialsOf(spec),
        ...branchOptsOf(spec),
      };
    case "commit":
      return {
        mode: "commit",
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-template-expression -- a bare input or env reference is a proxy object typed as string; the template coerces it to its {{…}} token
        sha: `${spec.sha}`,
        ...gitCredentialsOf(spec),
      };
  }
  const where = ctx.stepKey ? `Step "${ctx.stepKey}" repo` : "repo";
  throw new AuthoringError(
    "STEP_REPO_INVALID",
    `${where}: repo mode must be readOnly, readWrite or commit`,
  );
}

/**
 * Throws when the compiled `repo.baseBranch` or `repo.sha` has an `{{env.X}}` token the
 * step's environment doesn't allow (undeclared, or secret). `vars` is the
 * environment's var list, or `undefined` for an environment known only by
 * name: the server checks that one at publish.
 */
export function assertRepoFitsEnvironment(
  repo: RepoConfigInput | undefined,
  vars: readonly BaseBranchEnvVar[] | undefined,
  ctx: CompileRepoContext = {},
): void {
  if (repo === undefined || vars === undefined) return;
  const field = repo.mode === "commit" ? "sha" : "baseBranch";
  const template = repo.mode === "commit" ? repo.sha : repo.baseBranch;
  if (template == null) return;
  const problems = findBaseBranchEnvProblems(template, vars);
  if (problems.length === 0) return;
  const where = ctx.stepKey ? `Step "${ctx.stepKey}" repo` : "repo";
  throw new AuthoringError(
    field === "sha"
      ? "STEP_REPO_COMMIT_INVALID"
      : "STEP_REPO_BASE_BRANCH_INVALID",
    `${where}: ${field} ${problems.map((problem) => describeBaseBranchEnvProblem(problem, field)).join("; ")}`,
  );
}

function gitCredentialsOf(spec: GitCredentialsOpt): GitCredentialsOpt {
  return spec.gitCredentials !== undefined
    ? { gitCredentials: spec.gitCredentials }
    : {};
}

function branchOptsOf(spec: BranchOpts): BranchOpts {
  return spec.baseBranch !== undefined
    ? {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-template-expression -- a bare input or env reference is a proxy object typed as string; the template coerces it to its {{…}} token
        baseBranch: `${spec.baseBranch}`,
      }
    : {};
}

function toReadWriteConfig(spec: ReadWriteRepoSpec): RepoConfigInput {
  return {
    mode: "readWrite",
    ...gitCredentialsOf(spec),
    ...branchOptsOf(spec),
    ...(spec.message !== undefined
      ? {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-template-expression -- a bare input or result reference is a proxy object typed as string; the template coerces it to its {{…}} token
          message: `${spec.message}`,
        }
      : {}),
    ...(spec.onPushFailure !== undefined
      ? { onPushFailure: spec.onPushFailure }
      : {}),
    ...(spec.workBranch !== undefined ? { workBranch: spec.workBranch } : {}),
  };
}
