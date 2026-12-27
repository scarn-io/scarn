/**
 * HTTP connections (ADR 0040) through the relay and the tool listing, with
 * fake repos and a fake adapter (storing HTTP connections is Phase 2): an
 * admitted call goes to `managedHttpMcpAdapter` with the key's headers and
 * secret values, never to the MCP passthrough; a refused key records
 * `key_rejected`; an HTTP connection without a key is refused; and tools are
 * listed from the operations, then served from the cache.
 */
import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { listManagedConnectionTools } from "@/connections/managed-mcp-connection/application/list-managed-connection-tools";
import type {
  ManagedHttpMcpAdapter,
  ManagedHttpMcpRequest,
} from "@/connections/managed-mcp-connection/application/managed-http-mcp-adapter";
import type { ManagedKeySecrets } from "@/connections/managed-mcp-connection/application/managed-key-secrets";
import type { ManagedMcpPassthrough } from "@/connections/managed-mcp-connection/application/managed-mcp-passthrough";
import { ManagedMcpToolCache } from "@/connections/managed-mcp-connection/application/managed-mcp-tool-cache";
import type { ManagedMcpToolLister } from "@/connections/managed-mcp-connection/application/managed-mcp-tool-lister";
import {
  relayManagedMcpCall,
  type RelayManagedMcpCallDeps,
} from "@/connections/managed-mcp-connection/application/relay-managed-mcp-call";
import {
  isServingManagedConnection,
  ManagedConnectionEntity,
} from "@/connections/managed-mcp-connection/domain/managed-connection-entity";
import type { ManagedConnectionEvent } from "@/connections/managed-mcp-connection/domain/managed-connection-event";
import type { ManagedHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { ManagedLaunchConnectionEntity } from "@/connections/managed-mcp-connection/domain/managed-launch-connection-entity";
import {
  launchClaimTokenDigest,
  randomRelayCapability,
  relayCapabilityDigest,
} from "@/connections/managed-mcp-connection/domain/managed-launch-digests";
import { concurrentTest } from "tests/utils";

const NOW = new Date("2026-12-26T10:00:00.000Z");
const KEY = "sk_live_acme";

const SERVER: ManagedHttpConnectionServer = {
  kind: "http",
  resource: "https://api.acme.com/v1",
  definition: {
    baseUrl: "https://api.acme.com/v1",
    operations: [
      {
        name: "list_invoices",
        description: "List invoices",
        method: "GET",
        path: "/invoices",
      },
    ],
    requestTool: false,
    readOnly: false,
  },
};

const keyConnection = (projectId: UuidV7, userId: UuidV7) =>
  ManagedConnectionEntity.create({
    name: "acme",
    label: "Acme",
    preset: null,
    server: SERVER,
    projectId,
    now: NOW,
  }).useKey({
    method: "apiKey",
    optionChoices: {},
    keyFields: { token: { project: "ACME_KEY" } },
    keyHeaders: { Authorization: "Bearer {token}" },
    server: SERVER,
    savedByUserId: userId,
    now: NOW,
  });

const oauthConnection = (projectId: UuidV7, userId: UuidV7) =>
  ManagedConnectionEntity.rehydrate({
    ...ManagedConnectionEntity.create({
      name: "acme",
      label: "Acme",
      preset: null,
      server: SERVER,
      projectId,
      now: NOW,
    }).toJSON(),
    state: "ready",
    generation: 1,
    activeGrantId: createUuidV7(),
    connectedByUserId: userId,
  });

const secrets: ManagedKeySecrets = {
  existingProjectSecretNames: (_projectId, names) =>
    Promise.resolve(new Set(names)),
  readProjectSecretValues: () => Promise.resolve(new Map([["ACME_KEY", KEY]])),
};

const failingPassthrough: ManagedMcpPassthrough = {
  callTimeoutMs: 5_000,
  forward: () => {
    throw new Error("an HTTP connection must not reach the MCP passthrough");
  },
};

const fakeAdapter = (keyRejected: boolean) => {
  const served: ManagedHttpMcpRequest[] = [];
  const adapter: ManagedHttpMcpAdapter = {
    serve: (request) => {
      served.push(request);
      return Promise.resolve({
        forwarded: {
          kind: "forwarded",
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          body: new Response('{"jsonrpc":"2.0","id":1,"result":{}}').body,
          closed: Promise.resolve(),
        },
        keyRejected,
      });
    },
    listTools: (server) =>
      server.definition.operations.map((operation) => ({
        name: operation.name,
        inputSchema: { type: "object" },
      })),
  };
  return { adapter, served };
};

const relayFor = (
  connection: ManagedConnectionEntity,
  options: { keyRejected?: boolean } = {},
) => {
  if (!isServingManagedConnection(connection)) {
    throw new Error("expected a serving connection");
  }
  const claimToken = randomRelayCapability();
  const capability = randomRelayCapability();
  const launch = ManagedLaunchConnectionEntity.create({
    projectId: connection.projectId,
    taskRunId: createUuidV7(),
    claimTokenDigest: launchClaimTokenDigest(claimToken),
    entryKey: "acme",
    connection,
    capabilityDigest: relayCapabilityDigest(capability),
    now: NOW,
  });
  const events: ManagedConnectionEvent[] = [];
  const { adapter, served } = fakeAdapter(options.keyRejected ?? false);
  const deps = {
    managedLaunchRepo: {
      loadAdmission: () =>
        Promise.resolve({
          launch,
          connection,
          run: {
            id: launch.taskRunId,
            projectId: connection.projectId,
            taskId: createUuidV7(),
            status: "running",
            claimToken,
            claimedByUserId: createUuidV7(),
            leaseExpiresAt: new Date(NOW.getTime() + 60_000),
            executionDeadlineAt: null,
          },
        }),
      insertOperation: () => Promise.resolve(true),
      deleteOperation: () => Promise.resolve(),
      saveSessionBinding: () => Promise.resolve(true),
    },
    managedConnectionEventRepo: {
      append: (event: ManagedConnectionEvent) => {
        events.push(event);
        return Promise.resolve();
      },
    },
    managedMcpPassthrough: failingPassthrough,
    managedHttpMcpAdapter: adapter,
    managedKeySecrets: secrets,
    runAfterResponse: () => undefined,
    timeProvider: { now: () => NOW },
  } as unknown as RelayManagedMcpCallDeps;
  const call = () =>
    relayManagedMcpCall(
      {
        launchConnectionId: launch.id,
        request: new Request(`https://scarn.test/mcp-relay/${launch.id}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${capability}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
        }),
      },
      deps,
    );
  return { call, served, events };
};

describe("relayManagedMcpCall for an HTTP connection", () => {
  concurrentTest(
    "serves the call through the HTTP adapter with the key",
    async () => {
      const connection = keyConnection(createUuidV7(), createUuidV7());
      const { call, served, events } = relayFor(connection);

      const response = await call();

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        jsonrpc: "2.0",
        id: 1,
        result: {},
      });
      expect(served).toHaveLength(1);
      expect(served[0]).toMatchObject({
        label: "Acme",
        server: SERVER,
        method: "POST",
        authHeaders: { Authorization: `Bearer ${KEY}` },
        secretValues: [KEY],
      });
      expect(events).toEqual([]);
    },
  );

  concurrentTest("a refused key records key_rejected", async () => {
    const connection = keyConnection(createUuidV7(), createUuidV7());
    const { call, events } = relayFor(connection, { keyRejected: true });

    const response = await call();

    expect(response.status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "key_rejected",
      projectId: connection.projectId,
      connectionId: connection.id,
      actorUserId: null,
      generation: connection.generation,
    });
  });

  concurrentTest(
    "refuses an HTTP connection signed in with OAuth",
    async () => {
      const connection = oauthConnection(createUuidV7(), createUuidV7());
      const { call, served } = relayFor(connection);

      let refusal: object | null = null;
      try {
        await call();
      } catch (error) {
        refusal = error as object;
      }

      expect(refusal).toMatchObject({
        code: "MANAGED_HTTP_CONNECTION_KEY_REQUIRED",
        status: 409,
      });
      expect(served).toEqual([]);
    },
  );
});

describe("listManagedConnectionTools for an HTTP connection", () => {
  concurrentTest(
    "lists from the operations with no network call, then from the cache",
    async () => {
      const projectId = createUuidV7();
      const connection = keyConnection(projectId, createUuidV7());
      const { adapter } = fakeAdapter(false);
      let listed = 0;
      const deps = {
        userAuthz: {
          requireProjectMember: () =>
            Promise.resolve({ permissions: ["executions:write"] }),
        } as unknown as UserAuthorizationService,
        managedConnectionRepo: {
          findById: () => Promise.resolve(connection),
        },
        managedMcpToolLister: {
          listTools: () => {
            throw new Error("an HTTP connection must not be listed over MCP");
          },
        } satisfies ManagedMcpToolLister,
        managedHttpMcpAdapter: {
          listTools: (server: ManagedHttpConnectionServer) => {
            listed += 1;
            return adapter.listTools(server);
          },
        },
        managedKeySecrets: secrets,
        managedMcpToolCache: new ManagedMcpToolCache(),
        timeProvider: { now: () => NOW },
      } as unknown as Parameters<typeof listManagedConnectionTools>[1];
      const input = { projectId, connectionId: connection.id };

      const first = await listManagedConnectionTools(input, deps);
      const second = await listManagedConnectionTools(input, deps);

      expect(first).toMatchObject({
        tools: [{ name: "list_invoices" }],
        cached: false,
      });
      expect(second.cached).toBe(true);
      expect(listed).toBe(1);
    },
  );
});
