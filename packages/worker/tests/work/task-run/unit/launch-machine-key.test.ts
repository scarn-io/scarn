/**
 * Machine keys for project connectors (plan decision 18, phase 6): a
 * connection-auth server whose compiled `machineKeys` have every field
 * variable in the host's `.scarn/.env` calls the server directly with the
 * key's headers and skips the relay, without the catalog. Without the
 * variables it goes through the relay; with neither, the launch fails
 * naming both fixes. A row pushed before `machineKeys` still gets a catalog
 * connector's keys.
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import type { OpenCodeMcpServers } from "../../../../src/common/contracts/opencode-mcp";
import { ManagedConnectionNotReadyError } from "../../../../src/work/task-run/application/managed-connection-not-ready-error";
import { planStepEnv } from "../../../../src/work/task-run/application/resolve-step-env";
import type {
  ManagedLaunchResult,
  RegisterManagedLaunch,
} from "../../../../src/work/task-run/contracts/managed-launch-types";
import { DefaultLocalProjectRuntimeEnvironmentOrchestrator } from "../../../../src/work/task-run/infra/local-project-runtime-environment";
import {
  buildLaunchInput,
  buildOrchestratorFakeDeps,
  rejectionOf,
} from "./helpers/orchestrator-launch-fakes";

const BILLING_URL = "https://mcp.eu.acme-billing.test/mcp";
const RELAY_URL = "http://host.docker.internal:3000/api/mcp-relay/launch-1";
const CAPABILITY = "synthetic-relay-capability-31cd";
const TOKEN = "synthetic-acme-token-5b9e";

let workspace: string;
let providerOutputDir: string;

beforeEach(async () => {
  workspace = await mkdtemp(path.join(os.tmpdir(), "machine-key-"));
  providerOutputDir = await mkdtemp(
    path.join(os.tmpdir(), "machine-key-provider-"),
  );
});

afterEach(async () => {
  await Promise.all(
    [workspace, providerOutputDir].map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

const billingStep: OpenCodeMcpServers = {
  billing: {
    type: "remote",
    url: BILLING_URL,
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

function startLaunch(
  opencodeMcpJson: OpenCodeMcpServers,
  localEnvVars: Record<string, string>,
  register: RegisterManagedLaunch,
) {
  const deps = buildOrchestratorFakeDeps({
    workspacePath: workspace,
    providerOutputDir,
    log: [],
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
  const launched = orchestrator.launch({
    ...buildLaunchInput(),
    opencodeMcpJson,
    stepEnv: resolved.stepEnv,
    resolveMcpEnv,
    registerManagedLaunch: register,
    localEnvVars,
  });
  return { launched, deps };
}

async function launch(
  opencodeMcpJson: OpenCodeMcpServers,
  localEnvVars: Record<string, string>,
  register: RegisterManagedLaunch,
) {
  const { launched, deps } = startLaunch(
    opencodeMcpJson,
    localEnvVars,
    register,
  );
  const env = await launched;
  const content = deps.opencodeBootstrap.startInputs[0]?.opencodeConfigContent;
  const servers = (
    JSON.parse(content ?? "{}") as {
      mcp: { servers: Record<string, Record<string, unknown> | undefined> };
    }
  ).mcp.servers;
  return { env, servers };
}

describe("launch with a project connector's machine key", () => {
  test("the key's variable calls the server directly and skips the relay", async () => {
    const register = registration();
    const { env, servers } = await launch(
      billingStep,
      { ACME_BILLING_TOKEN: TOKEN, ACME_BILLING_REGION: "eu" },
      register,
    );
    try {
      expect(register).not.toHaveBeenCalled();
      expect(servers["billing"]).toMatchObject({
        type: "remote",
        url: BILLING_URL,
        headers: { Authorization: `Bearer ${TOKEN}` },
        oauth: false,
      });
      expect(servers["billing"]).not.toHaveProperty("machineKeys");
      expect(servers["billing"]).not.toHaveProperty("auth");
      expect(env.secretValues).toContain(TOKEN);
    } finally {
      await env.cleanup();
    }
  });

  test("an option left to the connection asks the registration for its choice", async () => {
    const register = registration({
      connectionChoices: { billing: { region: "us" } },
    });
    const { env, servers } = await launch(
      billingStep,
      { ACME_BILLING_TOKEN: TOKEN },
      register,
    );
    try {
      expect(register).toHaveBeenCalledWith({
        runtimeKind: "devcontainer",
        entries: {},
        remotesWithoutAuth: {},
        machineOverrides: ["billing"],
      });
      expect(servers["billing"]).toMatchObject({
        url: "https://mcp.us.acme-billing.test/mcp",
      });
    } finally {
      await env.cleanup();
    }
  });

  test("without the key's variable the project connection is used through the relay", async () => {
    const register = registration();
    const { env, servers } = await launch(billingStep, {}, register);
    try {
      expect(register).toHaveBeenCalledWith({
        runtimeKind: "devcontainer",
        entries: { billing: { url: BILLING_URL } },
        remotesWithoutAuth: {},
      });
      expect(servers["billing"]).toMatchObject({
        url: RELAY_URL,
        headers: { Authorization: `Bearer ${CAPABILITY}` },
      });
      expect(servers["billing"]).not.toHaveProperty("machineKeys");
    } finally {
      await env.cleanup();
    }
  });

  test("with neither, the launch fails naming both fixes", async () => {
    const notReady = new ManagedConnectionNotReadyError({
      key: "billing",
      connection: "acme-billing",
      label: null,
    });
    const { launched, deps } = startLaunch(billingStep, {}, () =>
      Promise.reject(notReady),
    );
    const error = await rejectionOf(launched);
    expect(error).toBeInstanceOf(ManagedConnectionNotReadyError);
    const message = (error as Error).message;
    expect(message).toContain('"acme-billing" connection');
    expect(message).toContain("connect it in project settings");
    expect(message).toContain("set ACME_BILLING_TOKEN in .scarn/.env");
    expect((error as ManagedConnectionNotReadyError).details.key).toBe(
      "billing",
    );
    expect(deps.opencodeBootstrap.startInputs).toEqual([]);
  });

  test("a row pushed before machine keys still gets a catalog connector's", async () => {
    const register = registration();
    const { env, servers } = await launch(
      {
        github: {
          type: "remote",
          url: "https://api.githubcopilot.com/mcp/",
          auth: { connection: "github" },
        },
      },
      { GITHUB_PERSONAL_ACCESS_TOKEN: "synthetic-gh-token" },
      register,
    );
    try {
      expect(register).not.toHaveBeenCalled();
      expect(servers["github"]).toMatchObject({
        headers: { Authorization: "Bearer synthetic-gh-token" },
        oauth: false,
      });
    } finally {
      await env.cleanup();
    }
  });
});
