import { ConfigurationError } from "../../../lib/errors";
import { logWorkWarn } from "../../../work/task-run/application/work-logger";
import type { GitCredentialSourceSetting } from "../application/git-credential-source";

type Env = Record<string, string | undefined>;

export type GitCredentialRelayConfig = {
  /** Whether this worker offers git credentials to containers at all. */
  enabled: boolean;
  sourceMode: GitCredentialSourceSetting;
  extraHosts: readonly string[];
  bindAddress: string;
};

/**
 * Resolves the git credential relay configuration from environment variables.
 *
 *   - `SCARN_GIT_CREDENTIALS` is `on` or `off` (case-insensitive, trimmed).
 *     Unset or blank means `on`. The worker owner's consent: with `off` no
 *     relay is opened and the other settings are not validated. Anything else
 *     is `GIT_CREDENTIALS_INVALID`.
 *   - `SCARN_GIT_CREDENTIAL_SOURCE` is `host`, `project` or `auto`
 *     (case-insensitive, trimmed). Unset or blank means `auto`: `project`
 *     when the project's GitHub App covers the run's repo, else `host`.
 *     `api` is a deprecated alias of `project` (warned about once). Anything
 *     else is `GIT_CREDENTIAL_SOURCE_INVALID`.
 *   - `SCARN_GIT_CREDENTIAL_HOSTS` is a comma-separated list of extra
 *     `host[:port]` entries the relay may answer for, lowercased. Blank
 *     entries are skipped; a scheme, path, userinfo or whitespace inside an
 *     entry is `GIT_CREDENTIAL_HOSTS_INVALID`.
 *   - `SCARN_GIT_CREDENTIAL_RELAY_BIND` is the address the relay server binds.
 *     Unset or blank means `127.0.0.1` on macOS and Windows (Docker Desktop
 *     forwards `host.docker.internal` to it) and `0.0.0.0` on Linux.
 */
export function resolveGitCredentialRelayConfig(
  env: Env,
  platform: NodeJS.Platform = process.platform,
): GitCredentialRelayConfig {
  const bindAddress = resolveBindAddress(env, platform);
  if (!resolveEnabled(env)) {
    return { enabled: false, sourceMode: "auto", extraHosts: [], bindAddress };
  }
  return {
    enabled: true,
    sourceMode: resolveSourceMode(env),
    extraHosts: resolveExtraHosts(env),
    bindAddress,
  };
}

const HOST_ENTRY =
  /^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::\d+)?$/;

function resolveEnabled(env: Env): boolean {
  const raw = env["SCARN_GIT_CREDENTIALS"]?.trim().toLowerCase();
  if (!raw || raw === "on") {
    return true;
  }
  if (raw === "off") {
    return false;
  }
  throw new ConfigurationError(
    `Unknown SCARN_GIT_CREDENTIALS value '${raw}'. Valid values are 'on' and 'off'.`,
    "GIT_CREDENTIALS_INVALID",
  );
}

let warnedApiAlias = false;

function resolveSourceMode(env: Env): GitCredentialSourceSetting {
  const raw = env["SCARN_GIT_CREDENTIAL_SOURCE"]?.trim().toLowerCase();
  if (!raw || raw === "auto") {
    return "auto";
  }
  if (raw === "host" || raw === "project") {
    return raw;
  }
  if (raw === "api") {
    if (!warnedApiAlias) {
      warnedApiAlias = true;
      logWorkWarn(
        "git-credentials",
        "SCARN_GIT_CREDENTIAL_SOURCE=api is deprecated; use 'project'.",
      );
    }
    return "project";
  }
  throw new ConfigurationError(
    `Unknown SCARN_GIT_CREDENTIAL_SOURCE value '${raw}'. Valid values are 'host', 'project' and 'auto'.`,
    "GIT_CREDENTIAL_SOURCE_INVALID",
  );
}

function resolveExtraHosts(env: Env): string[] {
  const raw = env["SCARN_GIT_CREDENTIAL_HOSTS"];
  if (!raw?.trim()) {
    return [];
  }
  const hosts: string[] = [];
  for (const entry of raw.split(",")) {
    const host = entry.trim().toLowerCase();
    if (host === "") {
      continue;
    }
    if (!HOST_ENTRY.test(host)) {
      throw new ConfigurationError(
        `SCARN_GIT_CREDENTIAL_HOSTS entry '${host}' is not a host or host:port.`,
        "GIT_CREDENTIAL_HOSTS_INVALID",
      );
    }
    if (!hosts.includes(host)) {
      hosts.push(host);
    }
  }
  return hosts;
}

function resolveBindAddress(env: Env, platform: NodeJS.Platform): string {
  const configured = env["SCARN_GIT_CREDENTIAL_RELAY_BIND"]?.trim();
  return configured || defaultHostRelayBindAddress(platform);
}

/**
 * Where a worker-hosted server that containers reach through
 * `host.docker.internal` binds by default: `127.0.0.1` on macOS and Windows
 * (Docker Desktop forwards to it) and `0.0.0.0` on Linux.
 */
export function defaultHostRelayBindAddress(platform: NodeJS.Platform): string {
  return platform === "linux" ? "0.0.0.0" : "127.0.0.1";
}
