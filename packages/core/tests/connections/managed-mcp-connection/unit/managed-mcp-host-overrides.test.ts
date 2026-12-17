import { afterAll, describe, expect, test } from "bun:test";
import { GuardedFetch } from "@/connections/managed-mcp-connection/infra/guarded-fetch";
import {
  MANAGED_MCP_HOST_OVERRIDES_FLAG,
  resolveManagedMcpHostOverrides,
} from "@/connections/managed-mcp-connection/infra/managed-mcp-host-overrides";

describe("resolveManagedMcpHostOverrides", () => {
  const seen: { url: string; authorization: string | null }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      seen.push({
        url: request.url,
        authorization: request.headers.get("authorization"),
      });
      return new Response("ok");
    },
  });
  const fakeOrigin = `http://127.0.0.1:${String(server.port)}`;

  afterAll(async () => {
    await server.stop(true);
  });

  test("is off when the variable is unset or empty", () => {
    expect(resolveManagedMcpHostOverrides({})).toBeUndefined();
    expect(
      resolveManagedMcpHostOverrides({
        [MANAGED_MCP_HOST_OVERRIDES_FLAG]: " ",
      }),
    ).toBeUndefined();
  });

  test("can't be set in production", () => {
    for (const env of [
      { NODE_ENV: "production" },
      { VERCEL_ENV: "production" },
    ]) {
      expect(() =>
        resolveManagedMcpHostOverrides({
          ...env,
          [MANAGED_MCP_HOST_OVERRIDES_FLAG]: `mcp.example.com=${fakeOrigin}`,
        }),
      ).toThrow(/test-only/u);
    }
  });

  test("a malformed pair is refused", () => {
    expect(() =>
      resolveManagedMcpHostOverrides({
        [MANAGED_MCP_HOST_OVERRIDES_FLAG]: "mcp.example.com",
      }),
    ).toThrow(/host=origin/u);
  });

  test("a guard reaches an overridden host's fake at the real URL, path and headers kept", async () => {
    const transport = resolveManagedMcpHostOverrides({
      [MANAGED_MCP_HOST_OVERRIDES_FLAG]: `MCP.us5.datadoghq.com=${fakeOrigin}/us5/`,
    });
    const guard = new GuardedFetch({
      allowedOrigins: ["https://mcp.us5.datadoghq.com"],
      ...transport,
    });

    const response = await guard.request(
      "https://mcp.us5.datadoghq.com/v1/mcp?x=1",
      { method: "POST", headers: { authorization: "Bearer t" }, body: "{}" },
    );

    expect(await response.text()).toBe("ok");
    expect(seen).toEqual([
      { url: `${fakeOrigin}/us5/v1/mcp?x=1`, authorization: "Bearer t" },
    ]);
  });

  test("the guard's allow list still applies", async () => {
    const transport = resolveManagedMcpHostOverrides({
      [MANAGED_MCP_HOST_OVERRIDES_FLAG]: `mcp.us5.datadoghq.com=${fakeOrigin}`,
    });
    const guard = new GuardedFetch({
      allowedOrigins: ["https://mcp.datadoghq.com"],
      ...transport,
    });

    let failure: object | null = null;
    try {
      await guard.request("https://mcp.us5.datadoghq.com/v1/mcp", {
        method: "GET",
      });
    } catch (error) {
      failure = error as object;
    }

    expect(failure).toMatchObject({ failure: "blocked" });
  });
});
