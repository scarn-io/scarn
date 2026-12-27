import { describe, expect, test } from "bun:test";
import type { DiscoveredMcpServer } from "@scarn/worker";
import type { ConnectionsApi } from "../src/lib/connections-api";
import {
  resolveConnectTarget,
  type ConnectTargetInput,
} from "../src/lib/connections-custom";
import {
  runLoopbackSignIn,
  type LoopbackSignInTarget,
} from "../src/lib/connections-loopback";
import {
  baseInput,
  candidateConnection,
  fakeApi,
  ports,
  PROJECT_ID,
  rejectionOf,
} from "./connections-loopback-support";
import { createReporterRecorder } from "./utils";

/**
 * `connect <name>` for the project's HTTP connection saved with OAuth
 * settings: it is picked before the MCP config and signs in through its own
 * loopback connect route.
 */

function targetInput(
  api: ConnectionsApi,
  servers: DiscoveredMcpServer[] = [],
): { input: ConnectTargetInput } {
  return {
    input: {
      api,
      projectId: PROJECT_ID,
      name: "acme",
      preset: undefined,
      scopes: [],
      servers,
      skipped: [],
      yes: true,
      reporter: createReporterRecorder().reporter,
      isTty: true,
      prompt: () => Promise.resolve(true),
    },
  };
}

describe("resolveConnectTarget for an HTTP connection", () => {
  const http = (oauth: boolean) =>
    candidateConnection({
      name: "acme",
      label: "Acme",
      preset: null,
      kind: "http",
      http: {
        baseUrl: "https://api.acme.test/v1",
        operations: [],
        requestTool: false,
        readOnly: true,
        ...(oauth
          ? {
              oauth: {
                authorizationUrl: "https://auth.acme.test/authorize",
                tokenUrl: "https://auth.acme.test/token",
                scopes: ["read"],
                client: {
                  clientId: "acme-client",
                  clientSecret: { project: "ACME_CLIENT_SECRET" },
                },
              },
            }
          : {}),
      },
    });

  test("one with OAuth settings signs in through its connect route, before the MCP config", async () => {
    const { api, calls } = fakeApi(http(true));
    const { input } = targetInput(api, [
      {
        name: "acme",
        source: ".mcp.json",
        transport: "remote",
        config: { type: "remote", url: "https://mcp.acme.test/mcp" },
        requiredEnv: [],
        inlineSecrets: [],
        shadowed: [],
      },
    ]);

    const target = await resolveConnectTarget(input);

    expect(target).toEqual({ kind: "http", name: "acme" });
    expect(calls["probe"]).toBeUndefined();
    const recorder = createReporterRecorder();
    await runLoopbackSignIn({
      ...baseInput,
      target: target as LoopbackSignInTarget,
      yes: true,
      reporter: recorder.reporter,
      ports: ports(api),
    });
    expect(calls["connectHttpLoopback"]?.[0]).toMatchObject({
      projectId: PROJECT_ID,
      name: "acme",
    });
  });

  test("one that signs in with a key is a clear error", async () => {
    const { api } = fakeApi(http(false));
    const { input } = targetInput(api);

    const error = await rejectionOf(resolveConnectTarget(input));
    expect(error).toMatchObject({ code: "invalid_usage" });
    expect(error.message).toContain("signs in with a key");
  });
});
