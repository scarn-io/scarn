/**
 * What the authority fence costs in queries for a run launched with two
 * managed connections: one read of its open launches, one `FOR SHARE` read
 * of both connections in ID order and one read of both serving grants,
 * however many launches the run has.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import pg from "pg";
import { DrizzleAuthSessionRepo } from "@scarn/identity";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { startManagedConnection } from "@/connections/managed-mcp-connection/application/start-managed-connection";
import { runWithSqlClient } from "@/lib/db";
import {
  FAKE_MCP_NO_PRESET,
  FakeMcpOAuth,
} from "tests/connections/support/fake-mcp-oauth";
import type { ProjectSecretsTestUser } from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";
import { createRelayTestClient } from "./managed-mcp-relay-test-support";

const countingPool = () => {
  const statements: string[] = [];
  const pool = new pg.Pool({
    connectionString: process.env["DATABASE_URL"] ?? "",
    max: 2,
  });
  pool.on("connect", (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as { query: unknown }).query = (...args: unknown[]) => {
      const [first] = args;
      statements.push(
        typeof first === "string"
          ? first
          : ((first as { text?: string } | undefined)?.text ?? ""),
      );
      return query(...args);
    };
  });
  return { pool, statements };
};

const readsFrom = (statements: readonly string[], table: string) =>
  statements.filter((text) =>
    new RegExp(`^\\s*select\\b[\\s\\S]*\\bfrom "app"\\."${table}"`, "i").test(
      text,
    ),
  );

describe("managed authority fence query count", () => {
  const appRef: { current: ((request: Request) => Promise<Response>) | null } =
    { current: null };
  const acme = new FakeMcpOAuth({
    ...FAKE_MCP_NO_PRESET,
    toolPrefix: "acme-tool",
    fetchClientMetadata: (url) =>
      appRef.current?.(new Request(url)) ??
      Promise.resolve(new Response(null, { status: 503 })),
  }).start();
  const harness = createManagedConnectionHarness({
    loopbackOrigins: [acme.origin],
  });
  appRef.current = (request) => harness.app.handle(request);
  const { fake: notion, clock, appContext, apiClient, origin } = harness;
  const { launchIn } = createRelayTestClient(harness);
  const { pool, statements } = countingPool();

  afterEach(async () => {
    await harness.settleBackgroundTasks();
    notion.reset();
    acme.reset();
    clock.reset();
  });

  afterAll(async () => {
    await notion.stop();
    await acme.stop();
    await pool.end();
  });

  const connectAcme = async (
    owner: ProjectSecretsTestUser,
    projectId: UuidV7,
  ): Promise<UuidV7> => {
    const session = await new DrizzleAuthSessionRepo().loadByToken(
      owner.sessionToken,
    );
    if (!session) {
      throw new Error("expected the owner's session");
    }
    const started = await startManagedConnection(
      {
        projectId,
        definition: {
          name: "acme-docs",
          label: "Acme Docs",
          preset: null,
          server: {
            resource: acme.resource,
            issuerOrigin: acme.origin,
            clientRegistration: "cimd",
          },
        },
        binding: { kind: "browser", sessionId: session.id },
      },
      {
        ...appContext,
        userAuthz: appContext.createUserAuthorizationService(
          parseUuidV7(owner.userId),
        ),
      },
    );
    const callbackUrl = await harness.authorize(started.authorizationUrl);
    await harness.callback(callbackUrl, owner.authHeaders);
    const pending = await harness.getConnection(
      owner,
      projectId,
      started.connectionId,
    );
    if (!pending.candidate) {
      throw new Error("expected an acme candidate");
    }
    await unwrapAsync(
      harness
        .connections(projectId)({ connectionId: started.connectionId })
        .candidate.confirm.post(
          {
            candidateId: pending.candidate.id,
            fingerprint: pending.candidate.fingerprint,
            expectedVersion: pending.version,
          },
          { headers: { ...owner.authHeaders, origin } },
        ),
    );
    return parseUuidV7(started.connectionId);
  };

  /** A project with `notion` and `acme-docs` ready, and a run launched with both. */
  const launchWithBoth = async (label: string) => {
    const ready = await harness.connectToReady(label);
    const { owner } = ready;
    const projectId = parseUuidV7(ready.projectId);
    const acmeId = await connectAcme(owner, projectId);
    const launched = await launchIn(owner, projectId, ["notion", "acme-docs"], {
      "acme-docs": acme.resource,
    });
    return {
      owner,
      projectId,
      launched,
      connectionIds: [parseUuidV7(ready.connectionId), acmeId],
    };
  };

  const expectOneReadEach = () => {
    expect(
      readsFrom(statements, "managed_mcp_launch_connections").filter((text) =>
        text.includes('"claim_token_digest"'),
      ),
    ).toHaveLength(1);
    const connectionReads = readsFrom(statements, "managed_mcp_connections");
    expect(connectionReads).toHaveLength(1);
    expect(connectionReads[0]).toMatch(/ in \(\$1, \$2\)/);
    expect(connectionReads[0]).toMatch(
      /order by "app"\."managed_mcp_connections"\."id" asc for share$/,
    );
    const grantReads = readsFrom(statements, "managed_oauth_grants");
    expect(grantReads).toHaveLength(1);
    expect(grantReads[0]).toMatch(/ in \(\$1, \$2\)/);
  };

  test("a heartbeat reads both connections in one query and both grants in one", async () => {
    const { owner, launched } = await launchWithBoth("authority-queries-beat");

    statements.length = 0;
    const beat = await runWithSqlClient(
      pool,
      async () =>
        await unwrapAsync(
          apiClient.api["task-runs"]({
            taskRunId: launched.taskRunId,
          }).heartbeat.put(
            { claimToken: launched.claimToken, leaseDurationSeconds: 60 },
            { headers: owner.authHeaders },
          ),
        ),
    );

    expect(beat).toMatchObject({ status: "running", managedAuthority: "ok" });
    expectOneReadEach();
  });

  test("a completion's seal fence reads both connections in one query and both grants in one", async () => {
    const { owner, launched } = await launchWithBoth("authority-queries-seal");

    statements.length = 0;
    const completed = await runWithSqlClient(
      pool,
      async () =>
        await unwrapAsync(
          apiClient.api["task-runs"]({
            taskRunId: launched.taskRunId,
          }).completions.post(
            {
              claimToken: launched.claimToken,
              status: "succeeded",
              resultJson: { done: true },
              errorJson: null,
            },
            { headers: owner.authHeaders },
          ),
        ),
    );

    expect(completed.status).toBe("succeeded");
    expectOneReadEach();
  });

  test("a connection that no longer authorizes its launch reads no grant for it", async () => {
    const { owner, projectId, launched, connectionIds } = await launchWithBoth(
      "authority-queries-disconnected",
    );
    const [notionId] = connectionIds;
    if (!notionId) {
      throw new Error("expected the notion connection");
    }
    await harness.disconnect(owner, projectId, notionId);

    statements.length = 0;
    const beat = await runWithSqlClient(
      pool,
      async () =>
        await unwrapAsync(
          apiClient.api["task-runs"]({
            taskRunId: launched.taskRunId,
          }).heartbeat.put(
            { claimToken: launched.claimToken, leaseDurationSeconds: 60 },
            { headers: owner.authHeaders },
          ),
        ),
    );

    expect(beat).toMatchObject({
      managedAuthority: { lost: "disconnected" },
    });
    const grantReads = readsFrom(statements, "managed_oauth_grants");
    expect(grantReads).toHaveLength(1);
    expect(grantReads[0]).toMatch(/ in \(\$1\)/);
  });
});
