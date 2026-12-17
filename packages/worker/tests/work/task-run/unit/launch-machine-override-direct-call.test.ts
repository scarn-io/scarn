/**
 * A machine override end to end on the worker (plan verification: "a
 * `.scarn/.env` override bypasses the relay"): a launch whose host
 * `.scarn/.env` holds `DD_ACCESS_TOKEN` resolves the step's `datadog` server
 * to Datadog's own URL with `Authorization: Bearer <token>`, registers no
 * relay, and a real MCP tool call through that resolved server reaches the
 * server directly with the host's key.
 *
 * Datadog's real hostname can't be served locally, so `fetch` is redirected
 * from `mcp.datadoghq.com` to an in-process MCP fixture; everything else
 * (the launch, the MCP client and the fixture server) is real.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import type {
  OpenCodeMcpServers,
  ResolvedOpenCodeMcpServerConfig,
} from "../../../../src/common/contracts/opencode-mcp";
import { planStepEnv } from "../../../../src/work/task-run/application/resolve-step-env";
import type { RegisterManagedLaunch } from "../../../../src/work/task-run/contracts/managed-launch-types";
import { DefaultLocalProjectRuntimeEnvironmentOrchestrator } from "../../../../src/work/task-run/infra/local-project-runtime-environment";
import { SdkMcpToolCaller } from "../../../../src/work/task-run/infra/sdk-mcp-tool-caller";
import { serveToolCallFixtureOverHttp } from "./fixtures/tool-call-mcp-server";
import {
  buildLaunchInput,
  buildOrchestratorFakeDeps,
  type CallLog,
} from "./helpers/orchestrator-launch-fakes";

const DATADOG_URL = "https://mcp.datadoghq.com/v1/mcp";
const TOKEN = "synthetic-dd-access-token-5c1e";

let workspace: string;
let providerOutputDir: string;
let fixture: ReturnType<typeof serveToolCallFixtureOverHttp>;
const realFetch = globalThis.fetch;
const fetchedUrls: string[] = [];

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "override-direct-"));
  providerOutputDir = await mkdtemp(
    path.join(os.tmpdir(), "override-direct-provider-"),
  );
  fixture = serveToolCallFixtureOverHttp({});
  fetchedUrls.length = 0;
  const redirected = (input: string | URL | Request, init?: RequestInit) => {
    const url =
      input instanceof Request ? input.url : new URL(input).toString();
    fetchedUrls.push(url);
    return url === DATADOG_URL
      ? realFetch(fixture.url, init)
      : realFetch(input, init);
  };
  globalThis.fetch = Object.assign(redirected, {
    preconnect: realFetch.preconnect,
  });
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  await fixture.stop();
  await Promise.all(
    [workspace, providerOutputDir].map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

const datadogStep: OpenCodeMcpServers = {
  datadog: {
    type: "remote",
    url: DATADOG_URL,
    auth: { connection: "datadog" },
  },
};

describe("a .scarn/.env machine override", () => {
  test("calls Datadog directly with the host's token and never registers a relay", async () => {
    const register = vi.fn<RegisterManagedLaunch>(() =>
      Promise.reject(new Error("the relay must not be asked")),
    );
    const log: CallLog = [];
    const deps = buildOrchestratorFakeDeps({
      workspacePath: workspace,
      providerOutputDir,
      log,
    });
    const orchestrator = new DefaultLocalProjectRuntimeEnvironmentOrchestrator(
      undefined,
      deps,
    );
    const { resolved, resolveMcpEnv } = planStepEnv({
      envVars: null,
      inputJson: {},
      workerEnv: {},
      opencodeMcpJson: datadogStep,
    });
    const env = await orchestrator.launch({
      ...buildLaunchInput(),
      opencodeMcpJson: datadogStep,
      stepEnv: resolved.stepEnv,
      resolveMcpEnv,
      registerManagedLaunch: register,
      localEnvVars: { DD_ACCESS_TOKEN: TOKEN, DD_SITE: "datadoghq.com" },
    });
    try {
      expect(register).not.toHaveBeenCalled();
      const content =
        deps.opencodeBootstrap.startInputs[0]?.opencodeConfigContent;
      const server = (
        JSON.parse(content ?? "{}") as {
          mcp: { servers: Record<string, ResolvedOpenCodeMcpServerConfig> };
        }
      ).mcp.servers["datadog"];
      expect(server).toMatchObject({
        type: "remote",
        url: DATADOG_URL,
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      expect(env.secretValues).toContain(TOKEN);
      if (server === undefined) throw new Error("no datadog server");

      const outcome = await new SdkMcpToolCaller().call({
        server,
        placement: { kind: "host", workspaceDir: workspace },
        tool: "echo",
        args: { text: "hi" },
        env: {},
        timeoutMs: 15_000,
        signal: new AbortController().signal,
      });

      expect(outcome).toMatchObject({ status: "ok" });
      expect(fixture.calls).toEqual(["echo"]);
      expect(fixture.requestHeaders.length).toBeGreaterThan(0);
      for (const headers of fixture.requestHeaders) {
        expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      }
      expect(fetchedUrls.every((url) => url === DATADOG_URL)).toBe(true);
    } finally {
      await env.cleanup();
    }
  });
});
