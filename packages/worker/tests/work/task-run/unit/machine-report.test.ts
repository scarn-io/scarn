/**
 * The worker reports its machine: the machine id goes with every claim, and a
 * fresh report (providers re-checked) with every work-signal token request.
 * Providers are names only — no credential material ever leaves the machine.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "bun:test";
import { saveAuthProfile, setHomeDirForTests } from "@scarn/sdk/defaults";
import { buildProjectWorkSetup } from "../../../../src/work/task-run/application/project-work-setup";
import { processProjectWork } from "../../../../src/work/task-run/application/process-project-work";
import {
  createMachineReporter,
  toMachineProviders,
} from "../../../../src/work/task-run/infra/machine-report";
import { createTaskPlaneWorkerClient } from "../../../../src/work/task-run/infra/worker-api-client";
import type { WorkSignalClientOptions } from "../../../../src/work/task-run/infra/work-signal-client";
import { createRunTracker } from "./helpers/claimed-task-fixtures";

const USER_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe0a1";
const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe004";
const MACHINE_ID = "machine-7f3c";
const API_TOKEN = [
  { alg: "EdDSA" },
  { exp: Math.floor(Date.now() / 1000) + 900, jti: "jwt-1" },
]
  .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
  .concat("sig")
  .join(".");

const SENTINELS = {
  anthropicKey: "sk-ant-SENTINEL-ENV-ANTHROPIC",
  openaiKey: "sk-SENTINEL-ENV-OPENAI",
  authJsonKey: "SENTINEL-AUTHJSON-KEY",
  authJsonAccess: "SENTINEL-AUTHJSON-ACCESS",
  authJsonRefresh: "SENTINEL-AUTHJSON-REFRESH",
};

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let requests: { path: string; body: string }[];
let configHome: string;
let credentialHome: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/api/auth/token") {
        return Response.json({ token: API_TOKEN });
      }
      requests.push({ path, body: await request.text() });
      if (path.endsWith("/work-signal-token")) {
        return Response.json({
          url: "wss://signal.example",
          token: "signal-token",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      return Response.json([]);
    },
  });
  baseUrl = `http://127.0.0.1:${String(server.port)}`;
});

afterAll(async () => {
  await server.stop(true);
});

beforeEach(() => {
  requests = [];
  configHome = mkdtempSync(join(tmpdir(), "scarn-machine-config-"));
  credentialHome = mkdtempSync(join(tmpdir(), "scarn-machine-creds-"));
  setHomeDirForTests(configHome);
  saveAuthProfile(baseUrl, { accessToken: "session-token", userId: USER_ID });
});

afterEach(() => {
  setHomeDirForTests(undefined);
  rmSync(configHome, { recursive: true, force: true });
  rmSync(credentialHome, { recursive: true, force: true });
});

function writeAuthJson(content: Record<string, unknown>) {
  const dir = join(credentialHome, ".local", "share", "opencode");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "auth.json"), JSON.stringify(content));
}

describe("toMachineProviders", () => {
  test("lowercases, de-duplicates and drops ids the server would reject", () => {
    expect(
      toMachineProviders(
        ["Anthropic", "openai", "anthropic", "bad id!", "", "-x"],
        {},
      ),
    ).toEqual({ ids: ["anthropic", "openai"], defaultModel: null });
  });

  test("caps the list at 16 ids", () => {
    const names = Array.from({ length: 20 }, (_, index) => `p${String(index)}`);
    expect(toMachineProviders(names, {}).ids).toHaveLength(16);
  });

  test("reads AGENT_DEFAULT_MODEL and drops an invalid one", () => {
    expect(
      toMachineProviders([], {
        AGENT_DEFAULT_MODEL: " anthropic/claude-sonnet-4-5 ",
      }).defaultModel,
    ).toBe("anthropic/claude-sonnet-4-5");
    expect(
      toMachineProviders([], { AGENT_DEFAULT_MODEL: "not a model" })
        .defaultModel,
    ).toBeNull();
  });
});

describe("worker machine report", () => {
  test("sends the report with token requests, the id with claims, and never a credential", async () => {
    writeAuthJson({
      openrouter: { type: "api", key: SENTINELS.authJsonKey },
      github: {
        type: "oauth",
        access: SENTINELS.authJsonAccess,
        refresh: SENTINELS.authJsonRefresh,
        expires: 0,
      },
    });
    const env: NodeJS.ProcessEnv = {
      ANTHROPIC_API_KEY: SENTINELS.anthropicKey,
    };
    let signalOptions: WorkSignalClientOptions | undefined;

    const setup = await buildProjectWorkSetup(
      { projectId: PROJECT_ID, baseUrl },
      {
        createWorkerClient: (url, options) =>
          createTaskPlaneWorkerClient(url, {
            ...options,
            resolveUserId: () => Promise.resolve(USER_ID),
          }),
        createRunTracker,
        artifactStore: {} as never,
        runtimeEnvironmentOrchestrator: {
          launch: vi.fn(() => Promise.reject(new Error("Not used"))),
        },
        agentRunner: {} as never,
        sleep: () => Promise.resolve(),
        logger: { debug: vi.fn(), log: vi.fn(), error: vi.fn() },
        machine: createMachineReporter({
          machineId: MACHINE_ID,
          machineName: "build-box",
          cliVersion: "1.2.3",
          env,
          homeDir: credentialHome,
        }),
        createWorkSignalClient: (options) => {
          signalOptions = options;
          return {
            start: async () => (await options.fetchToken()) !== null,
            wake: () => new Promise<void>(() => {}),
            isConnected: () => true,
            disconnected: () => new Promise<void>(() => {}),
            stop: () => undefined,
          };
        },
      },
    );

    env["OPENAI_API_KEY"] = SENTINELS.openaiKey;
    env["AGENT_DEFAULT_MODEL"] = "openai/gpt-5";
    await signalOptions?.fetchToken();

    await processProjectWork({ ...setup.input, once: true }, setup.deps);
    setup.close();

    const tokenBodies = requests
      .filter(({ path }) => path.endsWith("/work-signal-token"))
      .map(({ body }) => JSON.parse(body) as Record<string, unknown>);
    expect(tokenBodies).toEqual([
      {
        workerId: expect.any(String) as string,
        machineId: MACHINE_ID,
        machineName: "build-box",
        cliVersion: "1.2.3",
        providers: {
          ids: ["anthropic", "github", "openrouter"],
          defaultModel: null,
        },
      },
      {
        workerId: expect.any(String) as string,
        machineId: MACHINE_ID,
        machineName: "build-box",
        cliVersion: "1.2.3",
        providers: {
          ids: ["anthropic", "github", "openai", "openrouter"],
          defaultModel: "openai/gpt-5",
        },
      },
    ]);
    for (const body of tokenBodies) {
      const providers = body["providers"] as { ids: string[] };
      for (const id of providers.ids) {
        expect(id).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
      }
      expect(Object.keys(body).sort()).toEqual([
        "cliVersion",
        "machineId",
        "machineName",
        "providers",
        "workerId",
      ]);
      expect(Object.keys(providers).sort()).toEqual(["defaultModel", "ids"]);
    }

    const claimBodies = requests
      .filter(({ path }) => path === "/api/task-runs/claims")
      .map(({ body }) => JSON.parse(body) as Record<string, unknown>);
    expect(claimBodies.length).toBeGreaterThan(0);
    for (const body of claimBodies) {
      expect(body["machineId"]).toBe(MACHINE_ID);
    }

    const sent = requests.map(({ body }) => body).join("\n");
    for (const sentinel of Object.values(SENTINELS)) {
      expect(sent).not.toContain(sentinel);
    }
  });

  test("omits machine fields when no machine reporter is configured", async () => {
    const setup = await buildProjectWorkSetup(
      { projectId: PROJECT_ID, baseUrl, once: true },
      {
        createWorkerClient: (url, options) =>
          createTaskPlaneWorkerClient(url, {
            ...options,
            resolveUserId: () => Promise.resolve(USER_ID),
          }),
        createRunTracker,
        artifactStore: {} as never,
        runtimeEnvironmentOrchestrator: {
          launch: vi.fn(() => Promise.reject(new Error("Not used"))),
        },
        agentRunner: {} as never,
        sleep: () => Promise.resolve(),
        logger: { debug: vi.fn(), log: vi.fn(), error: vi.fn() },
      },
    );
    await processProjectWork(setup.input, setup.deps);
    setup.close();

    const claim = requests.find(({ path }) => path === "/api/task-runs/claims");
    expect(JSON.parse(claim?.body ?? "{}")).not.toHaveProperty("machineId");
  });

  test("sends the project's machine overrides by name, never their values", async () => {
    const localEnv: Record<string, string> = {
      DD_API_KEY: "synthetic-dd-api-key-4c1e",
      DD_APPLICATION_KEY: "synthetic-dd-app-key-90ab",
    };
    let signalOptions: WorkSignalClientOptions | undefined;
    const setup = await buildProjectWorkSetup(
      {
        projectId: PROJECT_ID,
        baseUrl,
        readLocalEnv: () => Promise.resolve({ ...localEnv }),
      },
      {
        createWorkerClient: (url, options) =>
          createTaskPlaneWorkerClient(url, {
            ...options,
            resolveUserId: () => Promise.resolve(USER_ID),
          }),
        createRunTracker,
        artifactStore: {} as never,
        runtimeEnvironmentOrchestrator: {
          launch: vi.fn(() => Promise.reject(new Error("Not used"))),
        },
        agentRunner: {} as never,
        sleep: () => Promise.resolve(),
        logger: { debug: vi.fn(), log: vi.fn(), error: vi.fn() },
        machine: createMachineReporter({
          machineId: MACHINE_ID,
          env: {},
          homeDir: credentialHome,
        }),
        createWorkSignalClient: (options) => {
          signalOptions = options;
          return {
            start: async () => (await options.fetchToken()) !== null,
            wake: () => new Promise<void>(() => {}),
            isConnected: () => true,
            disconnected: () => new Promise<void>(() => {}),
            stop: () => undefined,
          };
        },
      },
    );
    delete localEnv["DD_APPLICATION_KEY"];
    await signalOptions?.fetchToken();
    setup.close();

    const tokenBodies = requests
      .filter(({ path }) => path.endsWith("/work-signal-token"))
      .map(({ body }) => JSON.parse(body) as Record<string, unknown>);
    expect(tokenBodies.map((body) => body["connectorOverrides"])).toEqual([
      [
        {
          connectorId: "datadog",
          methodId: "keys",
          envNames: ["DD_API_KEY", "DD_APPLICATION_KEY"],
        },
      ],
      [],
    ]);
    const sent = requests.map(({ body }) => body).join("\n");
    expect(sent).not.toContain("synthetic-dd-api-key-4c1e");
    expect(sent).not.toContain("synthetic-dd-app-key-90ab");
  });
});
