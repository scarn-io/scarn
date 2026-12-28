/**
 * A work dry run names where each connection-auth server gets its
 * credentials (plan decision 18): this machine's own key, the project
 * connection, or neither with both fixes.
 */
import { describe, expect, test } from "bun:test";
import { createScarnClient } from "@scarn/sdk";
import type { OpenCodeMcpServers } from "../../../../src/common/contracts/opencode-mcp";
import { prepareWorkDryRunHealthChecks } from "../../../../src/work/task-run/application/prepare-work-dry-run-health-checks";

const TOKEN = "synthetic-acme-token-77ad";

const servers: OpenCodeMcpServers = {
  billing: {
    type: "remote",
    url: "https://mcp.eu.acme-billing.test/mcp",
    auth: { connection: "acme-billing" },
    machineKeys: [
      {
        method: "token",
        url: "https://mcp.{region}.acme-billing.test/mcp",
        headers: { Authorization: "Bearer {token}" },
        envNames: { token: "ACME_BILLING_TOKEN" },
        options: {
          region: {
            env: "ACME_BILLING_REGION",
            default: "eu",
            choices: ["eu", "us"],
          },
        },
      },
    ],
  },
  docs: {
    type: "remote",
    url: "https://mcp.notion.com/mcp",
    auth: { connection: "notion" },
  },
};

function probeClient() {
  const calls: string[] = [];
  const client = createScarnClient("https://scarn.test", {
    fetch: (request) => {
      const url = new URL(
        request instanceof Request ? request.url : String(request),
      );
      calls.push(url.pathname);
      return Promise.resolve(
        Response.json(
          url.pathname.endsWith("/tools")
            ? { tools: [{ name: "search", inputSchema: {} }] }
            : [{ id: "connection", name: "notion", state: "ready" }],
        ),
      );
    },
  });
  return { client, calls };
}

async function credentialsFor(hostEnv: Record<string, string>) {
  const { client, calls } = probeClient();
  const plan = await prepareWorkDryRunHealthChecks({
    client,
    projectId: "project",
    opencodeMcpJson: servers,
    healthChecks: [],
    hostEnv,
  });
  const { credentials } = plan.mergeReports({
    mcpServers: [],
    healthChecks: [],
  });
  return { plan, credentials, calls };
}

describe("work dry-run credential sources", () => {
  test("a machine key serves its server in the runtime instead of the probe", async () => {
    const { plan, credentials } = await credentialsFor({
      ACME_BILLING_TOKEN: TOKEN,
    });
    expect(credentials).toEqual([
      {
        name: "billing",
        connection: "acme-billing",
        source: "machine-key",
        method: "token",
        envNames: ["ACME_BILLING_TOKEN"],
      },
      { name: "docs", connection: "notion", source: "connection" },
    ]);
    expect(Object.keys(plan.opencodeMcpJson ?? {})).toEqual(["billing"]);
    expect(plan.needsRuntime).toBe(true);
    expect(JSON.stringify(credentials)).not.toContain(TOKEN);
  });

  test("without the key or the connection, both fixes are named", async () => {
    const { plan, credentials } = await credentialsFor({});
    expect(credentials).toEqual([
      {
        name: "billing",
        connection: "acme-billing",
        source: "missing",
        fix: 'set ACME_BILLING_TOKEN in .scarn/.env, or connect "acme-billing" in Settings → Connections',
      },
      { name: "docs", connection: "notion", source: "connection" },
    ]);
    expect(plan.opencodeMcpJson).toEqual({});
  });

  test("a server with no machine key names only the connection", async () => {
    const { client } = probeClient();
    const plan = await prepareWorkDryRunHealthChecks({
      client,
      projectId: "project",
      opencodeMcpJson: {
        wiki: {
          type: "remote",
          url: "https://wiki.example.test/mcp",
          auth: { connection: "wiki" },
        },
      },
      healthChecks: [],
    });
    expect(
      plan.mergeReports({ mcpServers: [], healthChecks: [] }).credentials,
    ).toEqual([
      {
        name: "wiki",
        connection: "wiki",
        source: "missing",
        fix: 'connect "wiki" in Settings → Connections',
      },
    ]);
  });
});
