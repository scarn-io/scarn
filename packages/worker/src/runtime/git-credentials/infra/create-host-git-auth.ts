import { normaliseGitUrl } from "../../runtime-service/domain/git-mirror-key";
import {
  MACHINE_HOST_GIT_AUTH,
  type HostGitAccess,
  type HostGitAuth,
  type HostGitCommandAuth,
} from "../../runtime-service/application/host-git-auth";
import type {
  GitCredentialRunContext,
  GitCredentialSource,
  GitCredentialSourceSetting,
} from "../application/git-credential-source";
import { gitConfigEnvEntries } from "../domain/git-config-env";
import type { GitCredential } from "../domain/git-credential-protocol";
import {
  selectGitCredentialSourceFactory,
  type GitCredentialSourceFactories,
} from "./select-git-credential-source";

export type CreateHostGitAuthInput = {
  setting: GitCredentialSourceSetting;
  runContext: Omit<GitCredentialRunContext, "access">;
  factories?: GitCredentialSourceFactories | undefined;
  /** The environment host git inherits; existing `GIT_CONFIG_*` entries are kept. */
  baseEnv?: Record<string, string | undefined> | undefined;
};

/**
 * The {@link HostGitAuth} for one run, picked like the container's credential
 * source (`selectGitCredentialSourceFactory`): `host` → machine credentials;
 * `project`, or `auto` for a repo the project's GitHub App covers → a token
 * per command.
 *
 * Under `project`, each command against an `https` remote gets:
 * - an empty `credential.helper`, so the machine's helpers are not consulted;
 * - `http.<remote url>.extraHeader`, reset then set to
 *   `Authorization: Basic base64(x-access-token:<token>)`, scoped to that
 *   remote's URL (git matches it as a prefix of each request URL).
 *
 * Both travel as `GIT_CONFIG_*` env entries only. A remote the route issues
 * nothing for is `denied` (empty helper, no header) for the run's own repo and
 * for every repo under an explicit `project` setting; under `auto` another repo
 * (a submodule outside the App's scope) falls back to machine credentials.
 * Non-`https` remotes (ssh, local paths) always use the machine's own setup.
 */
export function createHostGitAuth(input: CreateHostGitAuthInput): HostGitAuth {
  const factory = selectGitCredentialSourceFactory(
    input.setting,
    input.factories,
  );
  const sources = new Map<HostGitAccess, GitCredentialSource>();
  const sourceFor = (access: HostGitAccess): GitCredentialSource => {
    let source = sources.get(access);
    if (source === undefined) {
      source = factory({ ...input.runContext, access });
      sources.set(access, source);
    }
    return source;
  };
  if (sourceFor("read").mode === "host") {
    return MACHINE_HOST_GIT_AUTH;
  }

  const baseEnv = input.baseEnv ?? process.env;
  const runRepo = httpsRemote(input.runContext.repoGitUrl);
  const fallbackToMachine = input.setting === "auto";

  return {
    mode: "project",
    async forCommand(gitUrl, access): Promise<HostGitCommandAuth> {
      const remote = httpsRemote(gitUrl);
      if (remote === null) {
        return { via: "host", env: {} };
      }
      const credential = await sourceFor(access).get({
        protocol: "https",
        host: remote.host,
        path: remote.path,
      });
      if (credential !== null) {
        return {
          via: "project",
          env: gitConfigEnvEntries(baseEnv, [
            NO_CREDENTIAL_HELPER,
            ...extraHeaderEntries(remote.url, credential),
          ]),
        };
      }
      const isRunRepo = runRepo !== null && runRepo.url === remote.url;
      if (fallbackToMachine && !isRunRepo) {
        return { via: "host", env: {} };
      }
      return {
        via: "denied",
        env: gitConfigEnvEntries(baseEnv, [NO_CREDENTIAL_HELPER]),
      };
    },
  };
}

const NO_CREDENTIAL_HELPER = { key: "credential.helper", value: "" };

function extraHeaderEntries(
  remoteUrl: string,
  credential: GitCredential,
): { key: string; value: string }[] {
  const basic = Buffer.from(
    `${credential.username}:${credential.password}`,
  ).toString("base64");
  const key = `http.${remoteUrl}.extraHeader`;
  return [
    { key, value: "" },
    { key, value: `Authorization: Basic ${basic}` },
  ];
}

type HttpsRemote = { url: string; host: string; path: string };

/**
 * The userinfo-free `https://host[:port]/path` of `gitUrl` as git will request
 * it (a trailing `.git` kept), or null for any other transport.
 */
function httpsRemote(gitUrl: string): HttpsRemote | null {
  if (normaliseGitUrl(gitUrl)?.startsWith("https://") !== true) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(gitUrl.trim());
  } catch {
    return null;
  }
  const path = parsed.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  if (path === "") {
    return null;
  }
  const host = parsed.host.toLowerCase();
  return { url: `https://${host}/${path}`, host, path };
}
