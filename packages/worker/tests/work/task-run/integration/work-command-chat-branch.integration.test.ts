/**
 * A chat run's branches through the real `scarn work` path (decision 6 of
 * `docs/plans/explicit-chats.md`): the worker checks out the base as a local
 * branch at the pinned commit, the agent pushes its own branch, and the run
 * reports that branch and its commit only when it is on the remote at HEAD.
 *
 * The agent is a code-kind fixture
 * (`.scarn/pipeline-builder/integration-chat-git-code-step.mjs`) that runs git
 * in the container, standing in for an agent's shell. The project's remote is
 * the harness's local bare repo, which the container reaches over HTTPS
 * through {@link HttpsGitBackend} (Basic auth required): with
 * `gitCredentials: "auto"` the real git credential relay supplies the
 * credential inside a container launched by the real devcontainer CLI (the
 * testcontainers launcher ignores `containerEnv`); with `"none"` there is no
 * relay and the push fails. An `"auto"` chat holds the repo grant
 * (`repo.write`), as a chat started with "Agent can push" does; without it
 * the push guardrail blocks the push. The worker's own end-of-run check runs on the host
 * checkout against the bare repo directly.
 *
 * Gated behind SCARN_INTEGRATION=true because it starts Docker containers.
 *
 * Run with:
 *   SCARN_INTEGRATION=true bun test tests/work/task-run/integration/work-command-chat-branch.integration.test.ts
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import {
  createGitCredentialRelaySessionOpener,
  resolveGitCredentialRelayConfig,
  type OpenGitCredentialRelaySession,
} from "../../../../src/runtime/git-credentials/infra";
import type { DevcontainerLauncher } from "../../../../src/runtime/runtime-service/application/devcontainer-launcher";
import { DevcontainerCliLauncher } from "../../../../src/runtime/runtime-service/infra/devcontainer-cli-launcher";
import { runProjectWork } from "../../../../src/work/task-run/application/run-project-work";
import {
  buildIntegrationDeps,
  type IntegrationDeps,
} from "./helpers/build-integration-deps";
import type { ContainerRegistry } from "./helpers/containers/container-registry";
import { FakeTaskRunWorkerClient } from "./helpers/fake-worker-client";
import { HttpsGitBackend } from "./helpers/https-git-backend";
import { buildSingleStepScenario } from "./helpers/scenario";

const execFileAsync = promisify(execFile);

const integrationEnabled = process.env["SCARN_INTEGRATION"] === "true";
const TEST_TIMEOUT_MS = 6 * 60 * 1000;
const CONFIG_PATH = ".devcontainer/chat-git/devcontainer.json";
const CODE_STEP_ENTRYPOINT = {
  sourceFile: ".scarn/pipeline-builder/integration-chat-git-code-step.mjs",
};
const USERNAME = "x-access-token";
const PASSWORD = "integration-relay-password-not-a-real-secret-7d21";
const WORKER_PACKAGE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);

type ChatStepInput = {
  commit: boolean;
  branch?: string | null;
  pushUrl?: string | null;
};

type ChatStepResult = {
  before: { branch: string; head: string; upstream: string };
  head: string;
  push: { status: number | null; stderr: string } | null;
};

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

function trackedCliLauncher(registry: ContainerRegistry): DevcontainerLauncher {
  const cli = new DevcontainerCliLauncher();
  return {
    resolveConfigPath: (input) => cli.resolveConfigPath(input),
    launch: async (input) => {
      const result = await cli.launch(input);
      registry.registerContainerId(result.containerId);
      return result;
    },
    stop: (containerId) => cli.stop(containerId),
  };
}

describe.skipIf(!integrationEnabled)("chat run branches (integration)", () => {
  const savedEnv: Record<string, string | undefined> = {};
  let homeDir: string;
  let built: IntegrationDeps | undefined;
  let backend: HttpsGitBackend | undefined;

  function setEnv(key: string, value: string): void {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key];
    process.env[key] = value;
  }

  beforeEach(async () => {
    process.env["TESTCONTAINERS_RYUK_DISABLED"] ??= "true";
    homeDir = await mkdtemp(path.join(os.tmpdir(), "scarn-chat-branch-it-"));
    setEnv("HOME", homeDir);
    setEnv(
      "SCARN_DEVCONTAINER_SCRIPT",
      process.env["SCARN_DEVCONTAINER_SCRIPT"] ??
        Bun.resolveSync(
          "@devcontainers/cli/dist/spec-node/devContainersSpecCLI.js",
          WORKER_PACKAGE_DIR,
        ),
    );
  });

  afterEach(async () => {
    await built?.containerRegistry.stopAll();
    built = undefined;
    await backend?.stop();
    backend = undefined;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key);
      else process.env[key] = value;
      Reflect.deleteProperty(savedEnv, key);
    }
    await rm(homeDir, { recursive: true, force: true }).catch(() => undefined);
  });

  /**
   * One harness per test: a shared bare remote served over HTTPS, and with
   * `"auto"` a real relay and the real devcontainer CLI.
   */
  async function harness(gitCredentials: "auto" | "none") {
    const bindAddress = resolveGitCredentialRelayConfig({}).bindAddress;
    const firstClient = new FakeTaskRunWorkerClient({
      projectId: createUuidV7(),
      steps: [],
      findings: {},
    });
    let authority = "";
    const relayOpener: OpenGitCredentialRelaySession | undefined =
      gitCredentials === "auto"
        ? (input) =>
            createGitCredentialRelaySessionOpener({
              config: resolveGitCredentialRelayConfig({
                SCARN_GIT_CREDENTIAL_HOSTS: authority,
              }),
              sourceFactory: () => ({
                mode: "host",
                get: () =>
                  Promise.resolve({
                    username: USERNAME,
                    password: PASSWORD,
                    expiresAt: null,
                  }),
              }),
              baseDir: path.join(homeDir, "git-credential-sessions"),
            })(input)
        : undefined;
    const integration = buildIntegrationDeps({
      workerClient: firstClient,
      verbose: process.env["SCARN_INTEGRATION_VERBOSE"] === "true",
      devcontainerLauncher:
        gitCredentials === "auto" ? trackedCliLauncher : undefined,
      openGitCredentialRelaySession: relayOpener,
    });
    built = integration;
    backend = new HttpsGitBackend(integration.remote.dir, {
      username: USERNAME,
      password: PASSWORD,
    });
    const port = await backend.start(bindAddress);
    authority = `host.docker.internal:${String(port)}`;
    const pushUrl = `https://${authority}${backend.repoPath}`;

    async function run(input: {
      step: ChatStepInput;
      baseWorkBranch?: string | null;
      baseCommit?: string | null;
    }) {
      const scenario = buildSingleStepScenario({
        projectId: createUuidV7(),
        taskRunId: createUuidV7(),
        findings: {},
        devcontainerConfigPath: CONFIG_PATH,
        codeEntrypoint: CODE_STEP_ENTRYPOINT,
        repo: { mode: "readOnly", gitCredentials, baseBranch: "main" },
        inputJson: input.step,
      });
      const step = scenario.steps[0];
      if (!step) throw new Error("scenario has no step");
      step.workerContext.task.conversationId = createUuidV7();
      step.workerContext.repo = { write: gitCredentials === "auto" };
      step.workerContext.baseWorkBranch = input.baseWorkBranch ?? null;
      step.workerContext.baseCommit = input.baseCommit ?? null;
      const workerClient = new FakeTaskRunWorkerClient(scenario);
      integration.deps.createWorkerClient = () => Promise.resolve(workerClient);
      const result = await runProjectWork(
        {
          projectId: scenario.projectId,
          baseUrl: "http://127.0.0.1:1",
          concurrency: 1,
          batchSize: 1,
          pollIntervalMs: 250,
          missingFindingsGraceMs: 5_000,
          leaseDurationSeconds: 60,
          once: true,
          sessionStartTimeoutMs: 60_000,
        },
        integration.deps,
      );
      expect(result.processedCount).toBe(1);
      expect(workerClient.failCalls).toEqual([]);
      expect(workerClient.completeCalls).toHaveLength(1);
      const complete = workerClient.completeCalls[0];
      if (!complete) throw new Error("no completion");
      return {
        complete: complete as typeof complete & { headCommit?: string | null },
        step: complete.resultJson as ChatStepResult,
      };
    }

    return { integration, run, pushUrl };
  }

  test(
    '"none": no credentials in the container, the push fails and nothing is reported',
    async () => {
      const { integration, run, pushUrl } = await harness("none");

      const { complete, step } = await run({
        step: { commit: true, branch: "feat/a", pushUrl },
      });

      expect(step.before.branch).toBe("main");
      expect(step.push?.status).not.toBe(0);
      expect(backend?.authOutcomes).not.toContain("accepted");
      expect(complete.workBranch).toBeNull();
      expect(complete.headCommit).toBeUndefined();
      expect(await integration.remote.branches()).toEqual(["main"]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '"auto": the agent pushes feat/a, the run records it, and a follow-up starts on feat/a at that commit',
    async () => {
      const { integration, run, pushUrl } = await harness("auto");

      const first = await run({
        step: { commit: true, branch: "feat/a", pushUrl },
      });

      expect(first.step.before.branch).toBe("main");
      expect(first.step.before.upstream).toBe("origin/main");
      expect(first.step.push).toMatchObject({ status: 0 });
      expect(backend?.authOutcomes).toContain("accepted");
      const pushed = await git(integration.remote.dir, ["rev-parse", "feat/a"]);
      expect(pushed).toBe(first.step.head);
      expect(first.complete.workBranch).toBe("feat/a");
      expect(first.complete.headCommit).toBe(pushed);

      const followUp = await run({
        step: { commit: false },
        baseWorkBranch: "feat/a",
        baseCommit: pushed,
      });

      expect(followUp.step.before).toEqual({
        branch: "feat/a",
        head: pushed,
        upstream: "origin/feat/a",
      });
      expect(followUp.complete.workBranch).toBeNull();
      expect(followUp.complete.headCommit).toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );

  test(
    '"auto": HEAD left on the pushed base branch, or on a branch never pushed, records nothing',
    async () => {
      const { integration, run, pushUrl } = await harness("auto");

      const onBase = await run({
        step: { commit: true, branch: null, pushUrl },
      });
      expect(onBase.step.push).toMatchObject({ status: 0 });
      expect(await git(integration.remote.dir, ["rev-parse", "main"])).toBe(
        onBase.step.head,
      );
      expect(onBase.complete.workBranch).toBeNull();
      expect(onBase.complete.headCommit).toBeUndefined();

      const unpushed = await run({
        step: { commit: true, branch: "feat/never" },
      });
      expect(unpushed.step.push).toBeNull();
      expect(unpushed.complete.workBranch).toBeNull();
      expect(unpushed.complete.headCommit).toBeUndefined();
      expect(await integration.remote.branches()).toEqual(["main"]);
    },
    TEST_TIMEOUT_MS,
  );
});
