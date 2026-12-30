import {
  githubApp,
  githubAppOperationPermission,
  type GitHubAppOperationPermission,
} from "@scarn/sdk/connectors";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { GitHubAppCredentials } from "@scarn/core/integrations/github-ingest/application/resolve-github-access-token";
import { findProjectGitHubInstallation } from "@scarn/core/integrations/github-installation/application/find-project-github-installation";
import {
  GitHubInstallationTokenError,
  mintGitHubInstallationToken,
  type InstallationToken,
} from "@scarn/core/integrations/github-installation/infra/mint-installation-token";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";
import type {
  GitHubAppTokenCache,
  GitHubAppTokenCacheKey,
} from "./github-app-token-cache";
import type {
  ManagedHttpMcpAdapter,
  ManagedHttpMcpRequest,
} from "./managed-http-mcp-adapter";
import type { ManagedMcpPassthroughResult } from "./managed-mcp-passthrough";

export type ServeGitHubAppCallDeps = {
  managedHttpMcpAdapter: ManagedHttpMcpAdapter;
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
  /** The Scarn GitHub App's credentials; null when the App isn't configured. */
  githubApp: GitHubAppCredentials | null;
  githubAppTokenCache: GitHubAppTokenCache;
  /** Mints installation tokens; `fetch` when absent. */
  githubFetch?: typeof fetch | undefined;
  timeProvider: TimeProvider;
};

type GitHubAppCallRequest = Pick<
  ManagedHttpMcpRequest,
  "method" | "headers" | "body" | "signal"
>;

type Forwarded = Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>;

/** Headers every GitHub REST call needs; neither the connector nor its sign-in method can set them. */
export const GITHUB_API_HEADERS: Readonly<Record<string, string>> =
  Object.freeze({
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "scarn",
  });

const { label } = githubApp;

/** An operation of the connector the relay mints for: `contents: write` never is (decision 7). */
const servedPermission = (
  name: string,
): GitHubAppOperationPermission | undefined => {
  const permission = githubAppOperationPermission(name);
  return permission === undefined ||
    Object.entries(permission).some(
      ([permissionName, level]) =>
        permissionName === "contents" && level === "write",
    )
    ? undefined
    : permission;
};

const githubAppServer = (): ManagedHttpConnectionServer => {
  const { backend } = githubApp;
  if (backend.type !== "http-api") {
    throw new Error("the github-app connector must have an http-api backend");
  }
  return {
    kind: "http",
    resource: backend.baseUrl,
    definition: {
      baseUrl: backend.baseUrl,
      operations: backend.operations.filter(
        (operation) => servedPermission(operation.name) !== undefined,
      ),
      requestTool: false,
      readOnly: false,
    },
  };
};

const SERVER = githubAppServer();

type JsonRpcId = string | number | null;

type ToolCall = {
  id: JsonRpcId;
  name: string;
  permission: GitHubAppOperationPermission;
  arguments: Readonly<Record<string, AnyJsonValue>>;
};

const isRecord = (
  value: AnyJsonValue | undefined,
): value is { [key: string]: AnyJsonValue } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isToolCall = (message: AnyJsonValue): boolean =>
  isRecord(message) && message["method"] === "tools/call";

/**
 * What the request body is, as far as signing it goes: a single
 * `tools/call` of an operation this connector serves (needs a token), a
 * batch holding a `tools/call` (refused: one token covers one repo), or
 * anything else, served with no token (`initialize`, `ping`, `tools/list`,
 * an unknown tool and malformed input never reach GitHub).
 */
const classify = (
  body: Uint8Array | null,
):
  | { kind: "call"; call: ToolCall }
  | { kind: "batched_call" }
  | { kind: "unsigned" } => {
  let parsed: AnyJsonValue;
  try {
    parsed = JSON.parse(
      new TextDecoder().decode(body ?? new Uint8Array()),
    ) as AnyJsonValue;
  } catch {
    return { kind: "unsigned" };
  }
  if (Array.isArray(parsed)) {
    return parsed.some(isToolCall)
      ? { kind: "batched_call" }
      : { kind: "unsigned" };
  }
  if (!isRecord(parsed) || !isToolCall(parsed)) {
    return { kind: "unsigned" };
  }
  const id = parsed["id"];
  const params = parsed["params"];
  const name = isRecord(params) ? params["name"] : undefined;
  const permission =
    typeof name === "string" ? servedPermission(name) : undefined;
  if (
    (typeof id !== "string" && typeof id !== "number" && id !== null) ||
    typeof name !== "string" ||
    permission === undefined
  ) {
    return { kind: "unsigned" };
  }
  const args = isRecord(params) ? params["arguments"] : undefined;
  return {
    kind: "call",
    call: { id, name, permission, arguments: isRecord(args) ? args : {} },
  };
};

const jsonAnswer = (body: object): Forwarded => ({
  kind: "forwarded",
  status: 200,
  headers: new Headers({ "content-type": "application/json" }),
  body: new Response(JSON.stringify(body)).body,
  closed: Promise.resolve(),
});

const rpcError = (id: JsonRpcId, code: number, message: string): Forwarded =>
  jsonAnswer({ jsonrpc: "2.0", id, error: { code, message } });

/** A refused call as an `isError` tool result whose text starts with its code. */
const toolError = (id: JsonRpcId, code: string, message: string): Forwarded =>
  jsonAnswer({
    jsonrpc: "2.0",
    id,
    result: {
      content: [{ type: "text", text: `${code}: ${message}` }],
      isError: true,
    },
  });

const permissionMissing = (call: ToolCall): string => {
  const needed = Object.entries(call.permission)
    .map(([name, level]) => `${name} (${level})`)
    .join(", ");
  return `The project's GitHub App installation hasn't been granted ${needed}, which ${call.name} needs. An owner of the GitHub account must approve the App's updated permissions.`;
};

class CallRefused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The project's active `github_app` integration covering `owner/name`. A
 * covering integration that isn't active (its installation suspended or
 * erroring) is `GITHUB_APP_INSTALLATION_INACTIVE`; none at all is
 * `GITHUB_APP_REPO_NOT_COVERED`.
 */
const coveringInstallation = async (
  projectId: UuidV7,
  owner: string,
  name: string,
  deps: ServeGitHubAppCallDeps,
) => {
  const integrations =
    await deps.projectIntegrationRepo.listByProjectId(projectId);
  const among = (candidates: typeof integrations) =>
    findProjectGitHubInstallation(
      { projectId, owner, name },
      {
        projectIntegrationRepo: {
          listByProjectId: () => Promise.resolve(candidates),
        },
      },
    );
  const covering = await among(
    integrations.filter((integration) => integration.status === "active"),
  );
  if (covering) {
    return covering;
  }
  if (await among(integrations)) {
    throw new CallRefused(
      "GITHUB_APP_INSTALLATION_INACTIVE",
      `The project's GitHub App integration covering ${owner}/${name} isn't active. A project admin must check the App's installation.`,
    );
  }
  throw new CallRefused(
    "GITHUB_APP_REPO_NOT_COVERED",
    `The project's GitHub App integration doesn't cover ${owner}/${name}. A project admin must add the repo to the App's integration.`,
  );
};

const mint = async (
  key: GitHubAppTokenCacheKey,
  call: ToolCall,
  deps: ServeGitHubAppCallDeps,
): Promise<InstallationToken> => {
  if (!deps.githubApp) {
    throw new CallRefused(
      "GITHUB_APP_NOT_CONFIGURED",
      "This Scarn server has no GitHub App configured.",
    );
  }
  try {
    const token = await mintGitHubInstallationToken({
      appId: deps.githubApp.appId,
      privateKey: deps.githubApp.privateKey,
      installationId: key.installationId,
      repositoryIds: [key.repoId],
      permissions: { ...key.permission },
      now: deps.timeProvider.now(),
      ...(deps.githubFetch ? { fetchImpl: deps.githubFetch } : {}),
    });
    deps.githubAppTokenCache.set(key, token);
    return token;
  } catch (error) {
    if (error instanceof GitHubInstallationTokenError) {
      if (error.status === 422) {
        throw new CallRefused(
          "GITHUB_APP_PERMISSION_MISSING",
          permissionMissing(call),
        );
      }
      throw new CallRefused(
        "GITHUB_REQUEST_FAILED",
        `GitHub refused an installation token for this call (HTTP ${String(error.status)}).`,
      );
    }
    throw error;
  }
};

/**
 * The relay's steps 3 and 4 for an App-served launch (ADR 0043, decisions
 * 5 and 7): the `github-app` connector's operations served as MCP by the
 * HTTP adapter, each call signed as the project's GitHub App.
 *
 * A `tools/call` names its repo in `owner` and `repo`. The project's active
 * `github_app` integration covering it is found on every call, so an
 * uninstall fails the next call. Its installation token is narrowed to that
 * repo and to the one permission the operation needs, and reused from
 * `githubAppTokenCache` until five minutes before it expires; a 401 drops
 * it and mints once more. The token is sent as `Authorization: Bearer` with
 * GitHub's API headers and redacted from everything handed back; it is
 * never logged. A refusal (repo not covered, integration inactive,
 * permission not granted, App not configured) comes back as an `isError`
 * tool result whose text starts with its code. A 403 "Resource not
 * accessible by integration" is `GITHUB_APP_PERMISSION_MISSING`, naming
 * the permission.
 */
export const serveGitHubAppCall = async (
  request: GitHubAppCallRequest,
  projectId: UuidV7,
  deps: ServeGitHubAppCallDeps,
): Promise<Forwarded> => {
  const send = (signed: { token: string; call: ToolCall } | null) =>
    deps.managedHttpMcpAdapter.serve({
      label,
      server: SERVER,
      method: request.method,
      headers: request.headers,
      body: request.body,
      authHeaders:
        signed === null ? {} : { authorization: `Bearer ${signed.token}` },
      authQuery: {},
      fixedHeaders: GITHUB_API_HEADERS,
      secretValues: signed === null ? [] : [signed.token],
      signIn: "githubApp",
      ...(signed === null
        ? {}
        : {
            permissionMissingMessage: `GITHUB_APP_PERMISSION_MISSING: ${permissionMissing(signed.call)}`,
          }),
      signal: request.signal,
    });

  const classified =
    request.method === "POST"
      ? classify(request.body)
      : ({ kind: "unsigned" } as const);
  if (classified.kind === "batched_call") {
    return rpcError(
      null,
      -32600,
      `${label} tool calls can't be batched: send each tools/call on its own`,
    );
  }
  if (classified.kind === "unsigned") {
    return (await send(null)).forwarded;
  }

  const { call } = classified;
  const owner = call.arguments["owner"];
  const repo = call.arguments["repo"];
  if (
    typeof owner !== "string" ||
    typeof repo !== "string" ||
    owner === "" ||
    repo === ""
  ) {
    return rpcError(
      call.id,
      -32602,
      `Invalid arguments for ${call.name}: owner and repo must be non-empty strings`,
    );
  }

  try {
    const covering = await coveringInstallation(projectId, owner, repo, deps);
    const key: GitHubAppTokenCacheKey = {
      installationId: covering.installationId,
      repoId: covering.repo.id,
      permission: call.permission,
    };
    let token =
      deps.githubAppTokenCache.get(key, deps.timeProvider.now()) ??
      (await mint(key, call, deps));
    let served = await send({ token: token.token, call });
    if (served.keyRejected) {
      deps.githubAppTokenCache.evict(key, token.token);
      await served.forwarded.body?.cancel().catch(() => undefined);
      token = await mint(key, call, deps);
      served = await send({ token: token.token, call });
      if (served.keyRejected) {
        deps.githubAppTokenCache.evict(key, token.token);
      }
    }
    return served.forwarded;
  } catch (error) {
    if (error instanceof CallRefused) {
      return toolError(call.id, error.code, error.message);
    }
    throw error;
  }
};
