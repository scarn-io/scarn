import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type {
  InstalledAiTool,
  OpencodeProviderCredentialCheck,
} from "@scarn/worker";
import { runInitAiStep } from "../src/commands/init";
import {
  ANTHROPIC_API_KEY_LOGIN,
  type AiConnectPorts,
  type AiLoginTarget,
} from "../src/lib/ensure-ai-connected";
import { createReporterRecorder } from "./utils";

/**
 * `scarn init`'s AI step, one transcript snapshot per detection case. The
 * transcript interleaves reporter output with the ports' side effects
 * (`> …` lines), so the snapshot shows both what the user reads and when the
 * terminal is handed to `opencode auth login`.
 */

const LAUNCHER = "/home/u/.scarn/runtimes/opencode/launch.sh";
const MISSING: OpencodeProviderCredentialCheck = {
  ok: false,
  remediation: "opencode auth login",
};

interface Scenario {
  ai?: boolean;
  interactive?: boolean;
  checks: OpencodeProviderCredentialCheck[];
  envKeys?: string[];
  detected?: InstalledAiTool[];
  choice?: AiLoginTarget | undefined;
  loginFails?: boolean;
}

async function transcript(scenario: Scenario): Promise<string> {
  const { reporter, calls, tasks } = createReporterRecorder();
  const lines: string[] = [];
  const reporterLines = () => {
    for (const call of calls.splice(0)) {
      lines.push(`${call.method}: ${call.message}`);
    }
    for (const task of tasks.splice(0)) {
      lines.push(`${task.method}: ${task.message}`);
    }
  };
  const side = (line: string) => {
    reporterLines();
    lines.push(`> ${line}`);
  };
  const checks = [...scenario.checks];
  const ports: AiConnectPorts = {
    ensureRuntime: () => {
      side("provision runtime");
      return Promise.resolve(LAUNCHER);
    },
    checkCredentials: () => Promise.resolve(checks.shift() ?? MISSING),
    envApiKeys: () => scenario.envKeys ?? [],
    detectInstalledTools: () => Promise.resolve(scenario.detected ?? []),
    chooseProvider: () => {
      side("prompt: Which AI should Scarn use?");
      return Promise.resolve(
        "choice" in scenario ? scenario.choice : undefined,
      );
    },
    runAuthLogin: (_launcherPath, target) => {
      side(
        `opencode auth login ${target.integration ?? ""} --method ${target.method ?? ""}`,
      );
      return scenario.loginFails === true
        ? Promise.reject(new Error("`opencode auth login` exited with code 1."))
        : Promise.resolve();
    },
  };

  const result = await runInitAiStep({
    ai: scenario.ai ?? true,
    interactive: scenario.interactive ?? true,
    reporter,
    ports,
  });
  reporterLines();
  lines.push(`= ${JSON.stringify(result)}`);
  return lines.join("\n");
}

let consoleErrorSpy: ReturnType<typeof spyOn<Console, "error">>;
let savedTelemetry: string | undefined;

beforeEach(() => {
  savedTelemetry = process.env["SCARN_TELEMETRY_DISABLED"];
  process.env["SCARN_TELEMETRY_DISABLED"] = "1";
  consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleErrorSpy.mockRestore();
  if (savedTelemetry === undefined) {
    Reflect.deleteProperty(process.env, "SCARN_TELEMETRY_DISABLED");
  } else {
    process.env["SCARN_TELEMETRY_DISABLED"] = savedTelemetry;
  }
});

describe("scarn init — AI step output", () => {
  test("ANTHROPIC_API_KEY in the environment", async () => {
    expect(
      await transcript({
        checks: [{ ok: true, providers: ["anthropic"] }],
        envKeys: ["ANTHROPIC_API_KEY"],
        detected: ["claude"],
      }),
    ).toMatchSnapshot();
  });

  test("OPENAI_API_KEY in the environment", async () => {
    expect(
      await transcript({
        checks: [{ ok: true, providers: ["openai"] }],
        envKeys: ["OPENAI_API_KEY"],
      }),
    ).toMatchSnapshot();
  });

  test("already connected through OpenCode", async () => {
    expect(
      await transcript({
        checks: [{ ok: true, providers: ["anthropic", "openai"] }],
      }),
    ).toMatchSnapshot();
  });

  test("Codex detected", async () => {
    expect(
      await transcript({
        checks: [MISSING, { ok: true, providers: ["openai"] }],
        detected: ["codex"],
      }),
    ).toMatchSnapshot();
  });

  test("Claude Code detected", async () => {
    expect(
      await transcript({
        checks: [MISSING, { ok: true, providers: ["anthropic"] }],
        detected: ["claude"],
      }),
    ).toMatchSnapshot();
  });

  test("neither detected, Anthropic chosen", async () => {
    expect(
      await transcript({
        checks: [MISSING, { ok: true, providers: ["anthropic"] }],
        detected: [],
        choice: ANTHROPIC_API_KEY_LOGIN,
      }),
    ).toMatchSnapshot();
  });

  test("neither detected, choice cancelled", async () => {
    expect(
      await transcript({ checks: [MISSING], detected: [], choice: undefined }),
    ).toMatchSnapshot();
  });

  test("login quit without connecting", async () => {
    expect(
      await transcript({ checks: [MISSING, MISSING], detected: ["codex"] }),
    ).toMatchSnapshot();
  });

  test("login fails", async () => {
    expect(
      await transcript({
        checks: [MISSING],
        detected: ["claude"],
        loginFails: true,
      }),
    ).toMatchSnapshot();
  });

  test("--no-ai", async () => {
    expect(
      await transcript({ ai: false, checks: [MISSING], detected: ["codex"] }),
    ).toMatchSnapshot();
  });

  test("non-interactive terminal", async () => {
    expect(
      await transcript({
        interactive: false,
        checks: [MISSING],
        detected: ["codex"],
      }),
    ).toMatchSnapshot();
  });
});
