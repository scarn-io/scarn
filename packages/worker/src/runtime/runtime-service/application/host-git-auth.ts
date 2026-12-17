/** What a host git command will do with the remote. */
export type HostGitAccess = "read" | "write";

/**
 * How one host git command authenticates:
 * - `host`: the worker machine's own git credentials (no extra env).
 * - `project`: a token from the project's GitHub App, in `env`.
 * - `denied`: no credential is offered and machine helpers are turned off,
 *   so git fails with its own authentication error.
 */
export type HostGitCommandAuth = {
  via: "host" | "project" | "denied";
  /** `GIT_CONFIG_*` entries to add to the command's environment. */
  env: Readonly<Record<string, string>>;
};

/**
 * Credentials for the git the worker runs itself (clone, mirror cache,
 * base-branch fetch, work-branch push), as opposed to the container's git.
 *
 * - `none`: the machine's own credentials, the `host` source.
 * - `project`: a token per command from the project's GitHub App. The token
 *   only ever travels in the command's `GIT_CONFIG_*` environment, never in
 *   argv, a config file or the URL.
 *
 * `forCommand` must not throw a message carrying credential material.
 */
export type HostGitAuth = {
  readonly mode: "none" | "project";
  forCommand(
    gitUrl: string,
    access: HostGitAccess,
  ): Promise<HostGitCommandAuth>;
};

export const MACHINE_HOST_GIT_AUTH: HostGitAuth = {
  mode: "none",
  forCommand: () => Promise.resolve({ via: "host", env: {} }),
};

/** The env a host git command adds for `gitUrl`; empty without `auth`. */
export async function hostGitCommandEnv(
  auth: HostGitAuth | undefined,
  gitUrl: string,
  access: HostGitAccess,
): Promise<Readonly<Record<string, string>>> {
  if (auth === undefined || auth.mode === "none") {
    return {};
  }
  return (await auth.forCommand(gitUrl, access)).env;
}
