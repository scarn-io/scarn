/**
 * A machine override (ADR 0035 decision 9): a catalog connector's
 * connection-auth server whose `apiKey` method variables are all in the
 * host's `.scarn/.env` calls the connector's server directly with the host's
 * key. It is not relayed, the registration names it in `machineOverrides`,
 * the key values are masked, and the log names variables, never values.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
  vi,
} from "bun:test";
import * as connectors from "@scarn/sdk/connectors";
import { mcpToolCatalog } from "@scarn/sdk/definitions/steps";
import type { OpenCodeMcpServers } from "../../../../src/common/contracts/opencode-mcp";
import { planStepEnv } from "../../../../src/work/task-run/application/resolve-step-env";
import * as workLogger from "../../../../src/work/task-run/application/work-logger";
import type {
  ManagedLaunchResult,
  RegisterManagedLaunch,
} from "../../../../src/work/task-run/contracts/managed-launch-types";
import { DefaultLocalProjectRuntimeEnvironmentOrchestrator } from "../../../../src/work/task-run/infra/local-project-runtime-environment";
import {
  buildLaunchInput,
  buildOrchestratorFakeDeps,
  type CallLog,
} from "./helpers/orchestrator-launch-fakes";

const DATADOG_URL = "https://mcp.datadoghq.com/v1/mcp";
const NOTION_URL = "https://mcp.notion.com/mcp";
const ACME_BILLING_URL = "https://api.acme-billing.test/v1";
const RELAY_URL = "http://host.docker.internal:3000/api/mcp-relay/launch-1";
const CAPABILITY = "synthetic-relay-capability-77aa";
const API_KEY = "synthetic-dd-api-key-1f3c";
const APP_KEY = "synthetic-dd-app-key-8e2b";

let workspace: string;
let providerOutputDir: string;

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "machine-override-"));
  providerOutputDir = await mkdtemp(
    path.join(os.tmpdir(), "machine-override-provider-"),
  );
});

afterEach(async () => {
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

function registration(result: Partial<ManagedLaunchResult> = {}) {
  return vi.fn<RegisterManagedLaunch>(({ entries }) =>
    Promise.resolve({
      entries: Object.fromEntries(
        Object.keys(entries).map((key) => [
          key,
          { relayUrl: RELAY_URL, capability: CAPABILITY },
        ]),
      ),
      connectionChoices: {},
      ...result,
    }),
  );
}

async function launch(
  opencodeMcpJson: OpenCodeMcpServers,
  localEnvVars: Record<string, string>,
  register: RegisterManagedLaunch,
) {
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
    opencodeMcpJson,
  });
  const env = await orchestrator.launch({
    ...buildLaunchInput(),
    opencodeMcpJson,
    stepEnv: resolved.stepEnv,
    resolveMcpEnv,
    registerManagedLaunch: register,
    localEnvVars,
  });
  const content = deps.opencodeBootstrap.startInputs[0]?.opencodeConfigContent;
  const servers = (
    JSON.parse(content ?? "{}") as {
      mcp: { servers: Record<string, Record<string, unknown> | undefined> };
    }
  ).mcp.servers;
  return { env, servers };
}

describe("launch with a machine override", () => {
  test("DD_API_KEY and DD_APPLICATION_KEY call Datadog directly beside a relayed server", async () => {
    const logSpy = spyOn(workLogger, "logWork");
    const register = registration();
    const { env, servers } = await launch(
      {
        ...datadogStep,
        notion: {
          type: "remote",
          url: NOTION_URL,
          auth: { connection: "notion" },
        },
      },
      { DD_API_KEY: API_KEY, DD_APPLICATION_KEY: APP_KEY },
      register,
    );
    try {
      expect(register).toHaveBeenCalledWith({
        runtimeKind: "devcontainer",
        entries: { notion: { url: NOTION_URL } },
        remotesWithoutAuth: {},
        machineOverrides: ["datadog"],
      });
      expect(servers["datadog"]).toMatchObject({
        type: "remote",
        url: DATADOG_URL,
        oauth: false,
        headers: { "DD-API-KEY": API_KEY, "DD-APPLICATION-KEY": APP_KEY },
      });
      expect(servers["notion"]).toMatchObject({ url: RELAY_URL });
      for (const secret of [CAPABILITY, API_KEY, APP_KEY]) {
        expect(env.secretValues).toContain(secret);
      }
      const overrideLog = logSpy.mock.calls.find(
        ([, message]) => message === "MCP server uses this machine's own key",
      );
      expect(overrideLog?.[2]).toMatchObject({
        key: "datadog",
        connection: "datadog",
        method: "keys",
        variables: ["DD_API_KEY", "DD_APPLICATION_KEY"],
        options: { site: "default" },
      });
      expect(JSON.stringify(logSpy.mock.calls)).not.toContain(API_KEY);
    } finally {
      await env.cleanup();
      logSpy.mockRestore();
    }
  });

  test("an override alone asks the registration for the connection's site and uses it", async () => {
    const register = registration({
      connectionChoices: { datadog: { site: "us5.datadoghq.com" } },
    });
    const { env, servers } = await launch(
      datadogStep,
      { DD_ACCESS_TOKEN: "synthetic-token" },
      register,
    );
    try {
      expect(register).toHaveBeenCalledWith({
        runtimeKind: "devcontainer",
        entries: {},
        remotesWithoutAuth: {},
        machineOverrides: ["datadog"],
      });
      expect(servers["datadog"]).toMatchObject({
        url: "https://mcp.us5.datadoghq.com/v1/mcp",
        headers: { Authorization: "Bearer synthetic-token" },
      });
    } finally {
      await env.cleanup();
    }
  });

  test("DD_SITE on the host picks the site without registering", async () => {
    const register = registration();
    const { env, servers } = await launch(
      datadogStep,
      { DD_ACCESS_TOKEN: "synthetic-token", DD_SITE: "datadoghq.eu" },
      register,
    );
    try {
      expect(register).not.toHaveBeenCalled();
      expect(servers["datadog"]).toMatchObject({
        url: "https://mcp.datadoghq.eu/v1/mcp",
      });
    } finally {
      await env.cleanup();
    }
  });

  test("a failed registration for choices only falls back to the default site", async () => {
    const register = vi.fn<RegisterManagedLaunch>(() =>
      Promise.reject(new Error("offline")),
    );
    const { env, servers } = await launch(
      datadogStep,
      { DD_ACCESS_TOKEN: "synthetic-token" },
      register,
    );
    try {
      expect(servers["datadog"]).toMatchObject({ url: DATADOG_URL });
    } finally {
      await env.cleanup();
    }
  });

  test("a partial method, or a server off the connector's URLs, still goes through the relay", async () => {
    for (const [step, envVars] of [
      [datadogStep, { DD_API_KEY: API_KEY }],
      [
        {
          datadog: {
            type: "remote",
            url: "https://proxy.example.test/mcp",
            auth: { connection: "datadog" },
          },
        },
        { DD_API_KEY: API_KEY, DD_APPLICATION_KEY: APP_KEY },
      ],
    ] as const) {
      const register = registration();
      const { env, servers } = await launch(step, envVars, register);
      try {
        expect(register.mock.calls[0]?.[0]).not.toHaveProperty(
          "machineOverrides",
        );
        expect(servers["datadog"]).toMatchObject({ url: RELAY_URL });
      } finally {
        await env.cleanup();
      }
    }
  });

  test("an http connector always goes through the relay, even with its key on the host", async () => {
    const acmeBilling = connectors.defineConnector({
      id: "acme-billing",
      label: "Acme Billing",
      description: "Acme's billing API.",
      backend: {
        type: "http-api",
        baseUrl: ACME_BILLING_URL,
        operations: [
          {
            name: "list_invoices",
            description: "Lists invoices, newest first.",
            method: "GET",
            path: "/invoices",
          },
        ],
      },
      auth: {
        key: {
          type: "apiKey",
          label: "API key",
          fields: { key: { label: "API key", env: "ACME_BILLING_KEY" } },
          headers: { "X-Api-Key": "{key}" },
        },
      },
      tools: mcpToolCatalog({ source: { server: "acme-billing" }, tools: {} }),
    });
    const lookup = spyOn(connectors, "connectorById").mockImplementation(
      (id: string) => (id === "acme-billing" ? acmeBilling : undefined),
    );
    const register = registration();
    try {
      const { env, servers } = await launch(
        {
          billing: {
            type: "remote",
            url: ACME_BILLING_URL,
            auth: { connection: "acme-billing" },
          },
        },
        { ACME_BILLING_KEY: "synthetic-acme-key" },
        register,
      );
      try {
        expect(register).toHaveBeenCalledWith({
          runtimeKind: "devcontainer",
          entries: { billing: { url: ACME_BILLING_URL } },
          remotesWithoutAuth: {},
        });
        expect(servers["billing"]).toMatchObject({
          url: RELAY_URL,
          headers: { Authorization: `Bearer ${CAPABILITY}` },
        });
      } finally {
        await env.cleanup();
      }
    } finally {
      lookup.mockRestore();
    }
  });
});
