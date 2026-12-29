import {
  describeBaseBranchEnvProblem,
  type BaseBranchEnvProblem,
} from "@scarn/shared-core/steps";
import { CoreValidationError } from "@scarn/core/lib/errors";

/** Chat config names an environment the project doesn't have, or has deleted (422). */
export class ChatConfigEnvironmentNotFoundError extends CoreValidationError {
  constructor(name: string) {
    super(
      `Environment "${name}" not found. Publish it before naming it in chat config.`,
      "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
      { name },
    );
  }
}

/**
 * Chat config's `git.baseBranch` has an `{{env.X}}` token its environment
 * doesn't declare, or that names a secret var (422).
 */
export class ChatConfigBaseBranchInvalidError extends CoreValidationError {
  constructor(problem: BaseBranchEnvProblem, environmentName: string | null) {
    super(
      `git.baseBranch: ${describeBaseBranchEnvProblem(problem)}${
        environmentName === null
          ? " (the repo's default environment)"
          : ` (environment "${environmentName}")`
      }`,
      "CHAT_CONFIG_BASE_BRANCH_INVALID",
      { token: problem.token, reason: problem.reason, environmentName },
    );
  }
}

/**
 * Chat config names a `per: "workItem"` named group (422): a chat has no
 * work item, so it could never join it.
 */
export class ChatConfigGroupNeedsWorkItemError extends CoreValidationError {
  constructor(name: string) {
    super(
      `Chat config can't join concurrency group "${name}": it is per work item, and a chat has no work item. Use a group with per: "project".`,
      "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
      { name },
    );
  }
}

/** Chat config grants work item tools beyond the `project` scope (422). */
export class ChatConfigGrantScopeError extends CoreValidationError {
  constructor(refusals: readonly string[]) {
    super(refusals.join("; "), "CHAT_CONFIG_GRANT_SCOPE", {
      refusals: [...refusals],
    });
  }
}
