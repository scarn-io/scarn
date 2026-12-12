import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  OPENCODE_RUNTIME_VERSION,
  type InstalledAiTool,
  type OpencodeProviderCredentialCheck,
} from "@scarn/worker";
import { CliError } from "../src/lib/cli-error";
import {
  AI_NOT_CONNECTED_LINE,
  ANTHROPIC_API_KEY_LOGIN,
  ANY_PROVIDER_LOGIN,
  buildProviderChoices,
  CONNECT_CLAUDE_LINE,
  CONNECT_CODEX_LINE,
  CONNECT_DID_NOT_COMPLETE_MESSAGE,
  CONNECT_HANDOFF_LINE,
  CONNECT_HEADER_LINES,
  CONNECT_LATER_LINE,
  COPILOT_LOGIN,
  detectedLoginTarget,
  ensureAiConnected,
  NON_INTERACTIVE_AI_LINE,
  OPENAI_CHATGPT_LOGIN,
  readEnvApiKeys,
  type AiConnectPorts,
  type AiLoginTarget,
} from "../src/lib/ensure-ai-connected";
import { createReporterRecorder, type RecordedReport } from "./utils";

/**
 * The AI-connect step shared by `init` and `pipelines design`. Every port is
 * a spy — no network, no filesystem, no real subprocess. The reporter is a
 * recorder sharing one ordered log with the ports, because the order is the
 * contract: the clack block closes before the login owns the tty and reopens
 * after.
 */

const LAUNCHER = `/home/u/.scarn/runtimes/opencode/${OPENCODE_RUNTIME_VERSION}/launch.sh`;
const OK: OpencodeProviderCredentialCheck = {
  ok: true,
  providers: ["anthropic"],
};
const MISSING: OpencodeProviderCredentialCheck = {
  ok: false,
  remediation: "opencode auth login",
};

function setup(overrides: {
  checks?: readonly OpencodeProviderCredentialCheck[];
  envKeys?: readonly string[];
  detected?: InstalledAiTool[];
  choice?: AiLoginTarget | undefined;
  runAuthLogin?: () => Promise<void>;
  interactive?: boolean;
  launcherPath?: string | undefined;
  onNotConnected?: "fail" | "continue";
}) {
  const recorder = createReporterRecorder();
  const log = recorder.calls;
  const checks = [...(overrides.checks ?? [OK])];
  const logins: { launcherPath: string; target: AiLoginTarget }[] = [];
  const ports: AiConnectPorts = {
    ensureRuntime: () => {
      log.push({ method: "port:ensureRuntime", message: "" });
      return Promise.resolve(LAUNCHER);
    },
    checkCredentials: (launcherPath) => {
      log.push({
        method: "port:checkCredentials",
        message: launcherPath ?? "",
      });
      return Promise.resolve(checks.shift() ?? MISSING);
    },
    envApiKeys: () => overrides.envKeys ?? [],
    detectInstalledTools: () => {
      log.push({ method: "port:detectInstalledTools", message: "" });
      return Promise.resolve(overrides.detected ?? []);
    },
    chooseProvider: (input) => {
      log.push({
        method: "port:chooseProvider",
        message: input.copilot ? "copilot" : "",
      });
      return Promise.resolve(
        "choice" in overrides ? overrides.choice : OPENAI_CHATGPT_LOGIN,
      );
    },
    runAuthLogin: (launcherPath, target) => {
      logins.push({ launcherPath, target });
      log.push({
        method: "port:runAuthLogin",
        message: `${target.integration ?? "*"}/${target.method ?? "*"}`,
      });
      return overrides.runAuthLogin?.() ?? Promise.resolve();
    },
  };
  const run = () =>
    ensureAiConnected({
      interactive: overrides.interactive ?? true,
      launcherPath:
        "launcherPath" in overrides ? overrides.launcherPath : LAUNCHER,
      reporter: recorder.reporter,
      ports,
      resumeTitle: "Scarn pipeline designer",
      onNotConnected: overrides.onNotConnected ?? "fail",
    });
  return { run, log, logins };
}

function methods(log: readonly RecordedReport[]): string[] {
  return log.map((entry) => entry.method);
}

function infoLines(log: readonly RecordedReport[]): string[] {
  return log
    .filter((entry) => entry.method === "info")
    .map((entry) => entry.message);
}

async function expectRejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw new Error(`Expected an Error, received ${String(error)}`);
  }
  throw new Error("Expected a rejection, but it resolved.");
}

/**
 * Captures are observed through telemetry's own debug print with telemetry
 * disabled — nothing is sent and no anonymous id is persisted, so no
 * `mock.module` of `telemetry.ts` (process-wide in bun) is needed.
 */
const TELEMETRY_ENV = ["SCARN_TELEMETRY_DISABLED", "SCARN_TELEMETRY_DEBUG"];
let savedTelemetryEnv: Record<string, string | undefined> = {};
let consoleErrorSpy: ReturnType<typeof spyOn<Console, "error">>;

beforeEach(() => {
  savedTelemetryEnv = Object.fromEntries(
    TELEMETRY_ENV.map((key) => [key, process.env[key]]),
  );
  process.env["SCARN_TELEMETRY_DISABLED"] = "1";
  process.env["SCARN_TELEMETRY_DEBUG"] = "1";
  consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleErrorSpy.mockRestore();
  for (const [key, value] of Object.entries(savedTelemetryEnv)) {
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
});

type CapturedEvent = { event: string; properties?: Record<string, unknown> };

function capturedEvents(): CapturedEvent[] {
  return consoleErrorSpy.mock.calls
    .filter((args) => args[0] === "[scarn telemetry]")
    .map((args) => JSON.parse(String(args[1])) as CapturedEvent)
    .map(({ event, properties }) => ({ event, properties }));
}

describe("ensureAiConnected", () => {
  test("a credential already present skips detection and login", async () => {
    const { run, log } = setup({ checks: [OK] });

    const result = await run();

    expect(result).toEqual({ status: "connected", providers: ["anthropic"] });
    expect(methods(log)).toEqual(["port:checkCredentials", "success"]);
    expect(log[0]?.message).toBe(LAUNCHER);
    expect(log[1]?.message).toBe("AI provider ready (anthropic)");
    expect(capturedEvents()).toEqual([]);
  });

  test("an env API key is named as the source, without a prompt", async () => {
    const { run, log } = setup({
      checks: [{ ok: true, providers: ["openai"] }],
      envKeys: ["OPENAI_API_KEY"],
    });

    await run();

    expect(log.at(-1)?.message).toBe(
      "AI provider ready (openai) — using OPENAI_API_KEY from your environment",
    );
    expect(methods(log)).not.toContain("port:detectInstalledTools");
  });

  test("Codex: guides, closes the block, signs in with ChatGPT, reopens, rechecks", async () => {
    const { run, log } = setup({
      checks: [MISSING, { ok: true, providers: ["openai"] }],
      detected: ["codex"],
    });

    const result = await run();

    expect(result).toEqual({ status: "connected", providers: ["openai"] });
    expect(methods(log)).toEqual([
      "port:checkCredentials",
      "port:detectInstalledTools",
      ...CONNECT_HEADER_LINES.map(() => "info"),
      "info",
      "finish",
      "port:runAuthLogin",
      "start",
      "port:checkCredentials",
      "success",
    ]);
    expect(infoLines(log).at(-1)).toBe(CONNECT_CODEX_LINE);
    expect(
      log.find((entry) => entry.method === "port:runAuthLogin")?.message,
    ).toBe("openai/chatgpt-token-sharing");
    expect(log.find((entry) => entry.method === "finish")?.message).toBe(
      CONNECT_HANDOFF_LINE,
    );
    expect(log.find((entry) => entry.method === "start")?.message).toBe(
      "Scarn pipeline designer",
    );
    expect(capturedEvents()).toEqual([
      {
        event: "cli_provider_connect_started",
        properties: { detected: ["codex"] },
      },
      {
        event: "cli_provider_connect_completed",
        properties: { providers: ["openai"] },
      },
    ]);
  });

  test("Codex wins over Claude Code when both are installed", () => {
    expect(detectedLoginTarget(["claude", "codex"])?.target).toEqual(
      OPENAI_CHATGPT_LOGIN,
    );
  });

  test("Claude Code: asks for an Anthropic API key and says a subscription can't be used", async () => {
    const { run, log } = setup({
      checks: [MISSING, OK],
      detected: ["claude"],
    });

    await run();

    expect(infoLines(log).at(-1)).toBe(CONNECT_CLAUDE_LINE);
    expect(CONNECT_CLAUDE_LINE).toContain("Claude Pro/Max subscription can't");
    expect(
      log.find((entry) => entry.method === "port:runAuthLogin")?.message,
    ).toBe("anthropic/key");
    expect(methods(log)).not.toContain("port:chooseProvider");
  });

  test("neither: asks, and runs the chosen login", async () => {
    const { run, log } = setup({
      checks: [MISSING, OK],
      detected: ["copilot"],
      choice: ANTHROPIC_API_KEY_LOGIN,
    });

    await run();

    expect(
      log.find((entry) => entry.method === "port:chooseProvider")?.message,
    ).toBe("copilot");
    expect(
      log.find((entry) => entry.method === "port:runAuthLogin")?.message,
    ).toBe("anthropic/key");
  });

  test("the choices lead with OpenAI sign-in, then Anthropic API key", () => {
    expect(
      buildProviderChoices({ copilot: false }).map((c) => c.value),
    ).toEqual([
      OPENAI_CHATGPT_LOGIN,
      ANTHROPIC_API_KEY_LOGIN,
      ANY_PROVIDER_LOGIN,
    ]);
    expect(buildProviderChoices({ copilot: true }).map((c) => c.value)).toEqual(
      [
        OPENAI_CHATGPT_LOGIN,
        ANTHROPIC_API_KEY_LOGIN,
        COPILOT_LOGIN,
        ANY_PROVIDER_LOGIN,
      ],
    );
    const copy = JSON.stringify(buildProviderChoices({ copilot: true }));
    expect(copy).not.toContain("recommended");
  });

  test("provisions the runtime only when a login runs", async () => {
    const { run, log, logins } = setup({
      checks: [MISSING, OK],
      detected: ["codex"],
      launcherPath: undefined,
    });

    await run();

    expect(log[0]).toEqual({ method: "port:checkCredentials", message: "" });
    expect(methods(log)).toContain("port:ensureRuntime");
    expect(logins[0]?.launcherPath).toBe(LAUNCHER);
  });

  test("fail: throws opencode_login_failed when the recheck still finds nothing", async () => {
    const { run, log } = setup({ checks: [MISSING, MISSING] });

    const error = await expectRejection(run());

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe("opencode_login_failed");
    expect(error.message).toBe(CONNECT_DID_NOT_COMPLETE_MESSAGE);
    expect(methods(log)).not.toContain("success");
    expect(capturedEvents().map((entry) => entry.event)).toEqual([
      "cli_provider_connect_started",
    ]);
  });

  test("fail: a cancelled choice throws", async () => {
    const { run } = setup({ checks: [MISSING], choice: undefined });

    const error = await expectRejection(run());

    expect((error as CliError).code).toBe("opencode_login_failed");
  });

  test("fail: a failing login propagates without a success line", async () => {
    const { run, log } = setup({
      checks: [MISSING, OK],
      runAuthLogin: () => Promise.reject(new Error("login exploded")),
    });

    const error = await expectRejection(run());

    expect(error.message).toBe("login exploded");
    expect(methods(log)).not.toContain("success");
    expect(methods(log)).not.toContain("start");
  });

  test("continue: a failing login reopens the block and reports how to connect later", async () => {
    const { run, log } = setup({
      checks: [MISSING],
      detected: ["codex"],
      onNotConnected: "continue",
      runAuthLogin: () => Promise.reject(new Error("login exploded")),
    });

    const result = await run();

    expect(result).toEqual({ status: "not-connected" });
    expect(methods(log).slice(-4)).toEqual(["start", "warn", "warn", "info"]);
    expect(log.at(-2)?.message).toBe(AI_NOT_CONNECTED_LINE);
    expect(log.at(-1)?.message).toBe(CONNECT_LATER_LINE);
  });

  test("continue: a non-interactive terminal never prompts", async () => {
    const { run, log } = setup({
      checks: [MISSING],
      interactive: false,
      onNotConnected: "continue",
    });

    const result = await run();

    expect(result).toEqual({ status: "not-connected" });
    expect(methods(log)).not.toContain("port:detectInstalledTools");
    expect(methods(log)).not.toContain("port:runAuthLogin");
    expect(infoLines(log)).toEqual([
      NON_INTERACTIVE_AI_LINE,
      CONNECT_LATER_LINE,
    ]);
  });
});

describe("readEnvApiKeys", () => {
  test("names the set, non-blank keys only", () => {
    expect(
      readEnvApiKeys({ OPENAI_API_KEY: "sk-x", ANTHROPIC_API_KEY: " " }),
    ).toEqual(["OPENAI_API_KEY"]);
    expect(readEnvApiKeys({})).toEqual([]);
  });
});
