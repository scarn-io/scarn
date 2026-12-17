import type {
  GitCredentialSourceFactory,
  GitCredentialSourceSetting,
} from "../application/git-credential-source";
import { hostGitCredentialSourceFactory } from "./host-git-credential-source";
import { projectGitCredentialSourceFactory } from "./project-git-credential-source";

export type GitCredentialSourceFactories = {
  host: GitCredentialSourceFactory;
  project: GitCredentialSourceFactory;
};

const DEFAULT_FACTORIES: GitCredentialSourceFactories = {
  host: hostGitCredentialSourceFactory,
  project: projectGitCredentialSourceFactory,
};

/**
 * The per-run source factory for a `SCARN_GIT_CREDENTIAL_SOURCE` setting.
 * `auto` picks `project` for a run whose repo the project's GitHub App
 * covers, else `host`.
 */
export function selectGitCredentialSourceFactory(
  setting: GitCredentialSourceSetting,
  factories: GitCredentialSourceFactories = DEFAULT_FACTORIES,
): GitCredentialSourceFactory {
  if (setting !== "auto") {
    return factories[setting];
  }
  return (context) =>
    context.appCovered ? factories.project(context) : factories.host(context);
}
