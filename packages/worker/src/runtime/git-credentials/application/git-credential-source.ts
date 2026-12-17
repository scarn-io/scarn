import type { UuidV7 } from "../../../common/contracts/uuid-v7";
import type {
  GitCredential,
  GitCredentialQuery,
} from "../domain/git-credential-protocol";

/**
 * The seam between the relay and wherever a git credential comes from.
 *
 * - `host`: the worker host's own git credentials (`git credential fill`).
 * - `project`: a short-lived GitHub App installation token the Scarn API
 *   mints for this Task run from the project's GitHub App integration.
 */
export type GitCredentialSourceMode = "host" | "project";

/**
 * The worker's `SCARN_GIT_CREDENTIAL_SOURCE` setting: a source, or `auto`
 * (`project` when the project's GitHub App covers the run's repo, else
 * `host`).
 */
export type GitCredentialSourceSetting = GitCredentialSourceMode | "auto";

/** What the container's git will do with a credential. */
export type GitCredentialAccess = "read" | "write";

/**
 * The API's token route (`POST /task-runs/:taskRunId/git-credentials`): the
 * issued token, or the status and error `code` of any other answer. Rejects
 * only when the API can't be reached.
 */
export type IssueTaskRunGitCredential = (input: {
  taskRunId: string;
  claimToken: string;
  host: string;
  path: string;
  access: GitCredentialAccess;
}) => Promise<IssueTaskRunGitCredentialAnswer>;

export type IssueTaskRunGitCredentialAnswer =
  | {
      ok: true;
      credential: { username: string; password: string; expiresAt: string };
    }
  | { ok: false; status: number; code: string | null };

/** What a source may use to scope what it returns. */
export type GitCredentialRunContext = {
  taskRunId: UuidV7;
  claimToken: string;
  repoGitUrl: string;
  /** `write` only for a chat whose Task holds the repo grant. */
  access: GitCredentialAccess;
  /** The project's GitHub App covers the run's repo (worker context `repo.appCovered`). */
  appCovered: boolean;
  /** The token route, or `null` when the worker client has no API behind it. */
  issueGitCredential: IssueTaskRunGitCredential | null;
};

/**
 * Returns a credential for an already policy-approved query, or `null` when it
 * has none. A thrown error must not carry credential material.
 */
export type GitCredentialSource = {
  readonly mode: GitCredentialSourceMode;
  get(query: GitCredentialQuery): Promise<GitCredential | null>;
};

/** Built per Task run so a source can carry the run's claim token. */
export type GitCredentialSourceFactory = (
  context: GitCredentialRunContext,
) => GitCredentialSource;
