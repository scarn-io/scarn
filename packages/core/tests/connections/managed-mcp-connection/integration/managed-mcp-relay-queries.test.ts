/**
 * What a relayed call costs in queries: one statement reads the launch, its
 * run's claim and the connection, taking the connection `FOR SHARE`, before
 * the operation is leased by locking the launch and inserting only while
 * under the operation limit, without a savepoint. Once a call has acquired
 * the access token, later calls admitted under the same authority reuse it
 * from memory without locking the connection or reading the grant.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import pg from "pg";
import { runWithSqlClient } from "@/lib/db";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";
import { createRelayTestClient, rpc } from "./managed-mcp-relay-test-support";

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

/** The statements between the first `begin` and the `commit` that ends it. */
const firstTransaction = (statements: readonly string[]) => {
  const begin = statements.findIndex((text) => /^\s*begin\b/i.test(text));
  const commit = statements.findIndex(
    (text, index) => index > begin && /^\s*commit\b/i.test(text),
  );
  return statements.slice(begin + 1, commit);
};

describe("managed MCP relay admission query count", () => {
  const harness = createManagedConnectionHarness();
  const { fake, clock } = harness;
  const { launch, launchIn, relay } = createRelayTestClient(harness);
  const { pool, statements } = countingPool();

  afterEach(async () => {
    await harness.settleBackgroundTasks();
    fake.reset();
    clock.reset();
  });

  afterAll(async () => {
    await fake.stop();
    await pool.end();
  });

  const relayCounted = async (
    target: Parameters<typeof relay>[0],
  ): Promise<{ response: Response; body: string; statements: string[] }> => {
    statements.length = 0;
    const { response, body } = await runWithSqlClient(pool, async () => {
      const relayed = await relay(target, { body: rpc(1, "tools/list") });
      const text = await relayed.text();
      await harness.settleBackgroundTasks();
      return { response: relayed, body: text };
    });
    return { response, body, statements: statements.splice(0) };
  };

  const tokenStatements = (texts: readonly string[]) =>
    texts.filter(
      (text) =>
        /from "app"\."managed_mcp_connections".* for update/.test(text) ||
        /from "app"\."managed_oauth_grants"/.test(text),
    );

  test("admission reads the launch, run and connection in one statement", async () => {
    const target = await launch("relay-queries");

    statements.length = 0;
    const response = await runWithSqlClient(pool, async () => {
      const relayed = await relay(target, { body: rpc(1, "tools/list") });
      await relayed.text();
      await harness.settleBackgroundTasks();
      return relayed;
    });

    expect(response.status).toBe(200);
    const admission = firstTransaction(statements);
    const [first] = admission;
    expect(first).toMatch(/from "app"\."managed_mcp_launch_connections"/);
    expect(first).toMatch(
      /left join lateral \(select .* from "app"\."managed_mcp_connections" .* for share\) "pinned_connection" on true/,
    );
    expect(first).toMatch(/join "app"\."task_runs"/);
    expect(first).toMatch(/"capability_digest" = \$1/);
    expect(
      admission.filter(
        (text) =>
          /"capability_digest" = \$1/.test(text) ||
          /from "app"\."(task_runs|managed_mcp_connections)"/.test(text),
      ),
    ).toEqual([first ?? ""]);
  });

  test("admission leases the operation without a savepoint: lock, then a guarded insert", async () => {
    const target = await launch("relay-queries-lease");

    statements.length = 0;
    const response = await runWithSqlClient(pool, async () => {
      const relayed = await relay(target, { body: rpc(1, "tools/list") });
      await relayed.text();
      await harness.settleBackgroundTasks();
      return relayed;
    });

    expect(response.status).toBe(200);
    const admission = firstTransaction(statements);
    expect(admission.some((text) => /savepoint/i.test(text))).toBe(false);
    expect(admission).toHaveLength(3);
    const [, lock, insert] = admission;
    expect(lock).toMatch(/from "app"\."managed_mcp_launch_connections"/);
    expect(lock).toMatch(/for update$/);
    expect(insert).toMatch(/^insert into "app"\."managed_mcp_operations"/);
    expect(insert).toMatch(
      /where \(select count\(\*\) from "app"\."managed_mcp_operations" .*\) < \$\d+ returning "id"$/,
    );
  });

  const launchReady = async (label: string) => {
    const connected = await harness.connectToReady(label);
    const launched = await launchIn(connected.owner, connected.projectId);
    const entry = launched.entries["notion"];
    if (!entry) {
      throw new Error("expected a notion entry");
    }
    return { ...connected, target: entry };
  };

  const bearers = () =>
    fake.mcp.callsTo("tools/list").map((call) => call.authorization);

  test("a second call under the same authority reuses the access token from memory", async () => {
    const target = await launch("relay-queries-cached");

    const first = await relayCounted(target);
    const second = await relayCounted(target);

    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(200);
    expect(tokenStatements(first.statements)).toHaveLength(2);
    expect(first.statements).toHaveLength(10);
    expect(tokenStatements(second.statements)).toEqual([]);
    expect(second.statements).toHaveLength(6);
    const [firstBearer, secondBearer] = bearers();
    expect(secondBearer).toBe(firstBearer ?? "");
  });

  test("a disconnected connection is refused even while its token is cached", async () => {
    const { owner, projectId, connectionId, target } = await launchReady(
      "relay-queries-disconnect",
    );
    expect((await relayCounted(target)).response.status).toBe(200);

    await harness.disconnect(owner, projectId, connectionId);
    fake.mcp.calls.length = 0;
    const { response, body } = await relayCounted(target);

    expect(response.status).toBe(409);
    expect(JSON.parse(body)).toMatchObject({
      code: "MANAGED_CONNECTION_AUTHORITY_LOST",
      meta: { reason: "disconnected" },
    });
    expect(fake.mcp.calls).toHaveLength(0);
  });

  test("a reconnect misses the cache and serves the new grant's token", async () => {
    const { owner, projectId, connectionId, target } = await launchReady(
      "relay-queries-reconnect",
    );
    expect((await relayCounted(target)).response.status).toBe(200);

    const { pending, candidate } = await harness.reconnectToCandidate(
      owner,
      projectId,
      connectionId,
    );
    await unwrapAsync(
      harness
        .connections(projectId)({ connectionId })
        .candidate.confirm.post(
          {
            candidateId: candidate.id,
            fingerprint: candidate.fingerprint,
            expectedVersion: pending.version,
          },
          { headers: { ...owner.authHeaders, origin: harness.origin } },
        ),
    );
    const stale = await relayCounted(target);
    const relaunched = (await launchIn(owner, projectId)).entries["notion"];
    if (!relaunched) {
      throw new Error("expected a notion entry");
    }
    const fresh = await relayCounted(relaunched);

    expect(stale.response.status).toBe(409);
    expect(fresh.response.status).toBe(200);
    expect(tokenStatements(fresh.statements)).toHaveLength(2);
    const [before, after] = bearers();
    expect(after).not.toBe(before ?? "");
  });

  test("an upstream 401 drops the cached token and caches the refreshed one", async () => {
    const target = await launch("relay-queries-401");
    expect((await relayCounted(target)).response.status).toBe(200);

    fake.faults.mcp = "mcp_unauthorized_once";
    const rejected = await relayCounted(target);
    fake.faults.mcp = undefined;
    const after = await relayCounted(target);

    expect(rejected.response.status).toBe(200);
    expect(fake.refreshCount).toBe(1);
    expect(tokenStatements(rejected.statements).length).toBeGreaterThan(0);
    expect(after.response.status).toBe(200);
    expect(tokenStatements(after.statements)).toEqual([]);
    const [first, refused, resent, last] = bearers();
    expect(refused).toBe(first ?? "");
    expect(resent).not.toBe(first ?? "");
    expect(last).toBe(resent ?? "");
  });
});
