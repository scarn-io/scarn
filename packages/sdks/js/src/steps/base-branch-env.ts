/**
 * The authoring check that a step's `repo.baseBranch` or `repo.sha` `{{env.X}}` tokens fit
 * its environment. A copy of the server's (the SDK imports no workspace
 * package); `shared-core/tests/steps/sdk-copies.test.ts` runs both on the
 * same cases.
 */

const TOKEN_PATTERN = /\{\{([^}]+)\}\}/g;

/** Why a `{{env.X}}` token in a `baseBranch` doesn't fit the environment. */
export type BaseBranchEnvProblemReason = "undeclared" | "secret";

export type BaseBranchEnvProblem = {
  /** The whole token path, e.g. `env.TICKET`. */
  token: string;
  reason: BaseBranchEnvProblemReason;
};

/** The parts of an env var the base branch check reads (stored or write shape). */
export type BaseBranchEnvVar =
  | { name: string; source: "value" | "inherit"; secret: boolean }
  | { name: string; source: "secret" };

/**
 * Every `{{env.X}}` token in `baseBranch` that `vars` don't allow, in order
 * of appearance: `X` is not declared, or it is an `Env.secret` or a secret
 * `Env.inherit` (branch names end up in logs, git and the UI).
 */
export function findBaseBranchEnvProblems(
  baseBranch: string,
  vars: readonly BaseBranchEnvVar[],
): BaseBranchEnvProblem[] {
  const problems: BaseBranchEnvProblem[] = [];
  for (const match of baseBranch.matchAll(TOKEN_PATTERN)) {
    const path = (match[1] ?? "").trim();
    const [root, name, ...rest] = path.split(".");
    if (root !== "env" || name === undefined || rest.length > 0) continue;
    const entry = vars.find((candidate) => candidate.name === name);
    if (entry === undefined) {
      problems.push({ token: path, reason: "undeclared" });
    } else if (entry.source === "secret" || entry.secret) {
      problems.push({ token: path, reason: "secret" });
    }
  }
  return problems;
}

/** One line per problem, e.g. `{{env.TOKEN}} names a secret var`. */
export function describeBaseBranchEnvProblem(
  { token, reason }: BaseBranchEnvProblem,
  field: "baseBranch" | "sha" = "baseBranch",
): string {
  return reason === "secret"
    ? `{{${token}}} names a secret var; ${field === "sha" ? "commit SHAs" : "branch names"} end up in logs, git and the UI`
    : `{{${token}}} names a var the environment does not declare`;
}
