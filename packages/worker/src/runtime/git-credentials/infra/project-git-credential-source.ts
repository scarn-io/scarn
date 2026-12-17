import { logWorkWarn } from "../../../work/task-run/application/work-logger";
import type {
  GitCredentialAccess,
  GitCredentialRunContext,
  GitCredentialSource,
  GitCredentialSourceFactory,
  IssueTaskRunGitCredential,
} from "../application/git-credential-source";
import type {
  GitCredential,
  GitCredentialQuery,
} from "../domain/git-credential-protocol";

/**
 * A short-lived GitHub App installation token for one repo, from the API's
 * token route with the run's claim token (worker ADR 0001, "Revision: the
 * project source"). `access` is `write` only for a chat whose Task holds the
 * repo grant; the server decides what it actually issues.
 *
 * - A credential is cached per `host/path` until {@link REFRESH_BEFORE_EXPIRY_MS}
 *   before its `expiresAt`, so a clone with many fetches asks once.
 * - A 404 (`GIT_CREDENTIAL_REPO_NOT_COVERED`) is `null`: the project's App
 *   doesn't cover the repo.
 * - Any other 4xx (write not allowed, App permission missing, unsupported
 *   host, App not configured) is also `null`, with one warning naming the
 *   status and code, so git fails with its own authentication error.
 * - A 5xx, an unreachable API or a malformed answer throws; the relay audits
 *   it as an error and answers `quit=1`.
 *
 * Nothing here logs or throws the token.
 */

const LOG_SCOPE = "git-credentials";
export const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

export type ProjectGitCredentialSourceOptions = {
  taskRunId: string;
  claimToken: string;
  access: GitCredentialAccess;
  issue: IssueTaskRunGitCredential;
  now?: (() => number) | undefined;
};

export class ProjectGitCredentialSource implements GitCredentialSource {
  readonly mode = "project" as const;
  private readonly options: ProjectGitCredentialSourceOptions;
  private readonly now: () => number;
  private readonly cache = new Map<string, GitCredential>();

  constructor(options: ProjectGitCredentialSourceOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
  }

  async get(query: GitCredentialQuery): Promise<GitCredential | null> {
    if (query.path === null) {
      return null;
    }
    const key = `${query.host.toLowerCase()}/${query.path}`;
    const cached = this.cache.get(key);
    if (cached && this.isFresh(cached)) {
      return cached;
    }
    this.cache.delete(key);

    const answer = await this.options.issue({
      taskRunId: this.options.taskRunId,
      claimToken: this.options.claimToken,
      host: query.host,
      path: query.path,
      access: this.options.access,
    });
    if (answer.ok) {
      const credential = toGitCredential(answer.credential);
      this.cache.set(key, credential);
      return credential;
    }
    const { status, code } = answer;
    const described = `HTTP ${String(status)}${code === null ? "" : ` ${code}`}`;
    if (status === 404) {
      return null;
    }
    if (status >= 400 && status < 500) {
      logWorkWarn(
        LOG_SCOPE,
        `The API issued no git credential for ${key} (${described}).`,
        { taskRunId: this.options.taskRunId, status, code },
      );
      return null;
    }
    throw new Error(`The git credential route answered ${described}.`);
  }

  private isFresh(credential: GitCredential): boolean {
    return (
      credential.expiresAt !== null &&
      credential.expiresAt.getTime() - REFRESH_BEFORE_EXPIRY_MS > this.now()
    );
  }
}

function toGitCredential(issued: {
  username: string;
  password: string;
  expiresAt: string;
}): GitCredential {
  const expiresAt = new Date(issued.expiresAt);
  if (issued.password === "" || Number.isNaN(expiresAt.getTime())) {
    throw new Error("The git credential route answered with a malformed body.");
  }
  return { username: issued.username, password: issued.password, expiresAt };
}

/**
 * A run whose worker client has no API behind it gets a source that issues
 * nothing, so container git fails with its own authentication error.
 */
export const projectGitCredentialSourceFactory: GitCredentialSourceFactory = (
  context: GitCredentialRunContext,
) => {
  const issue = context.issueGitCredential;
  if (issue === null) {
    return { mode: "project", get: () => Promise.resolve(null) };
  }
  return new ProjectGitCredentialSource({
    taskRunId: context.taskRunId,
    claimToken: context.claimToken,
    access: context.access,
    issue,
  });
};
