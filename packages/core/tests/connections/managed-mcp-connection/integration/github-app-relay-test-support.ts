/** An App-served launch relayed with fake repos, the real HTTP adapter and a fake GitHub. */
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { GitHubAppTokenCache } from "@/connections/managed-mcp-connection/application/github-app-token-cache";
import type { ManagedMcpPassthrough } from "@/connections/managed-mcp-connection/application/managed-mcp-passthrough";
import {
  relayManagedMcpCall,
  type RelayManagedMcpCallDeps,
} from "@/connections/managed-mcp-connection/application/relay-managed-mcp-call";
import { ManagedLaunchConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-launch-connection-entity";
import {
  launchClaimTokenDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import { ManagedConnectionGuards } from "@/connections/managed-mcp-connection/infra/managed-connection-guards";
import {
  GitHubAppProjectIntegration,
  type ProjectIntegrationEntity,
} from "@/integrations/project-integration/domain/project-integration-entity";
import { TEST_APP_PRIVATE_KEY } from "tests/tasks/task-run/integration/issue-task-run-git-credential-test-support";

export const NOW = new Date("2026-12-29T10:00:00.000Z");
export const HOUR_MS = 60 * 60 * 1000;
export const INSTALLATION_ID = "4242";
export const REPO = { id: 9001, fullName: "acme/widgets" };

type Sent = { url: string; method: string; headers: Headers; body: string };

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

/** GitHub's token endpoint: mints `ghs_<n>` tokens expiring an hour after `now()`. */
const fakeTokenEndpoint = (
  now: () => Date,
  respond?: () => Response | null,
) => {
  const mints: { url: string; body: object }[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    mints.push({
      url: requestUrl(input),
      body: JSON.parse(
        typeof init?.body === "string" ? init.body : "{}",
      ) as object,
    });
    const answer = respond?.() ?? null;
    if (answer) return Promise.resolve(answer);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          token: `ghs_secret_${String(mints.length)}`,
          expires_at: new Date(now().getTime() + HOUR_MS).toISOString(),
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      ),
    );
  }) as typeof fetch;
  return { mints, fetchImpl };
};

/** GitHub's REST API behind the connection guard; echoes the bearer back by default. */
const fakeApi = (respond?: (sent: Sent) => Response) => {
  const sent: Sent[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    const request: Sent = {
      url: requestUrl(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
    };
    sent.push(request);
    return Promise.resolve(
      respond?.(request) ??
        new Response(
          JSON.stringify({
            id: 1,
            echoed: request.headers.get("authorization"),
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        ),
    );
  }) as typeof fetch;
  return { sent, fetchImpl };
};

const failingPassthrough: ManagedMcpPassthrough = {
  callTimeoutMs: 5_000,
  forward: () => {
    throw new Error("an App-served launch must not reach the MCP passthrough");
  },
};

export const appRelay = (
  options: {
    respondApi?: (sent: Sent) => Response;
    respondMint?: () => Response | null;
    integrations?: (projectId: UuidV7) => ProjectIntegrationEntity[];
  } = {},
) => {
  const projectId = createUuidV7();
  let now = NOW;
  const claimToken = randomRelayCapability();
  const capability = randomRelayCapability();
  const launch = ManagedLaunchConnectionEntity.createAppServed({
    projectId,
    taskRunId: createUuidV7(),
    claimTokenDigest: launchClaimTokenDigest(claimToken),
    entryKey: "github-app",
    capabilityDigest: relayCapabilityDigest(capability),
    now: NOW,
  });
  const integrations = {
    list: options.integrations?.(projectId) ?? [
      GitHubAppProjectIntegration.create({
        projectId,
        installationId: INSTALLATION_ID,
        scope: { repos: [REPO] },
      }),
    ],
  };
  const tokenEndpoint = fakeTokenEndpoint(() => now, options.respondMint);
  const api = fakeApi(options.respondApi);
  const operations: string[] = [];
  const deps = {
    managedLaunchRepo: {
      loadAdmission: () =>
        Promise.resolve({
          launch,
          connection: null,
          run: {
            id: launch.taskRunId,
            projectId,
            taskId: createUuidV7(),
            status: "running",
            claimToken,
            claimedByUserId: createUuidV7(),
            leaseExpiresAt: new Date(now.getTime() + 60_000),
            executionDeadlineAt: null,
          },
        }),
      insertOperation: () => {
        operations.push("leased");
        return Promise.resolve(true);
      },
      deleteOperation: () => {
        operations.push("released");
        return Promise.resolve();
      },
      saveSessionBinding: () => Promise.resolve(true),
    },
    managedMcpPassthrough: failingPassthrough,
    managedHttpMcpAdapter: new GuardedHttpMcpAdapter({
      guards: new ManagedConnectionGuards({
        transport: {
          resolveHost: () => Promise.resolve(["140.82.112.6"]),
          fetchImpl: api.fetchImpl,
        },
      }),
    }),
    projectIntegrationRepo: {
      listByProjectId: () => Promise.resolve(integrations.list),
    },
    githubApp: { appId: "123", privateKey: TEST_APP_PRIVATE_KEY },
    githubAppTokenCache: new GitHubAppTokenCache(),
    githubFetch: tokenEndpoint.fetchImpl,
    runAfterResponse: () => undefined,
    timeProvider: { now: () => now },
  } as unknown as RelayManagedMcpCallDeps;

  const call = async (message: object) => {
    const response = await relayManagedMcpCall(
      {
        launchConnectionId: launch.id,
        request: new Request(`https://scarn.test/mcp-relay/${launch.id}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${capability}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(message),
        }),
      },
      deps,
    );
    return { status: response.status, text: await response.text() };
  };
  const callTool = (name: string, args: object) =>
    call({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name, arguments: args },
    });
  const toolText = (text: string) => {
    const parsed = JSON.parse(text) as {
      result?: { content: { text: string }[]; isError?: boolean };
    };
    return {
      text: parsed.result?.content[0]?.text ?? "",
      isError: parsed.result?.isError === true,
    };
  };
  return {
    projectId,
    integrations,
    tokenEndpoint,
    api,
    operations,
    call,
    callTool,
    toolText,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
};

export const COMMENT = {
  owner: "acme",
  repo: "widgets",
  issue_number: 12,
  body: { body: "Hello from the bot" },
};
