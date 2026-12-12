import * as clack from "@clack/prompts";
import {
  assertInteractiveTerminal,
  checkOpencodeProviderCredentials,
  detectInstalledAiTools,
  hasFailedExitCode,
  launchOpencodeAuthLogin,
  type InstalledAiTool,
  type OpencodeProviderCredentialCheck,
} from "@scarn/worker";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { EnsureOpencodeRuntimePort } from "./design-runtime";
import type { BaseReporter } from "./reporter-types";
import { CliError } from "./cli-error";
import { captureMilestone } from "./telemetry";

/**
 * The AI-connect step shared by `scarn init` and `scarn pipelines design`:
 * make sure OpenCode has a model to talk to, and connect one in place when
 * not.
 *
 * It leads with the AI the user already has:
 * - `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` in the environment count as
 *   connected — no prompt.
 * - Codex detected: straight to OpenAI's "Sign in with ChatGPT".
 * - Claude Code detected: straight to the Anthropic API-key prompt, saying a
 *   Claude Pro/Max subscription can't be used.
 * - Neither: a choice, OpenAI (sign in) first, Anthropic (API key) second.
 *
 * The connection itself is always OpenCode's own `auth login`, pointed at the
 * chosen integration and method. Scarn never reads, copies, or proxies
 * another tool's tokens; detection reads tool names only.
 *
 * The integration and method ids were read from OpenCode 2.1.4 (the pinned
 * `OPENCODE_RUNTIME_VERSION`) via `auth login <integration> --method bogus`,
 * which lists the valid ids. Re-check them whenever that pin moves:
 *
 *   openai    → chatgpt-token-sharing ("Sign in with ChatGPT"),
 *               chatgpt-browser, chatgpt-headless, key
 *   anthropic → key (no Claude Pro/Max subscription option)
 *   github-copilot → device
 *
 * `init` runs it with `onNotConnected: "continue"`: a declined choice, a
 * cancelled login or a non-interactive terminal reports how to connect later
 * and lets `init` finish. The designer cannot run without a model, so
 * `pipelines design` uses `"fail"`.
 */

/** What `opencode auth login` should open. Omitted fields show OpenCode's picker. */
export interface AiLoginTarget {
  integration?: string;
  method?: string;
}

export const OPENAI_CHATGPT_LOGIN: AiLoginTarget = {
  integration: "openai",
  method: "chatgpt-token-sharing",
};
export const ANTHROPIC_API_KEY_LOGIN: AiLoginTarget = {
  integration: "anthropic",
  method: "key",
};
export const COPILOT_LOGIN: AiLoginTarget = {
  integration: "github-copilot",
  method: "device",
};
/** OpenCode's full integration picker. */
export const ANY_PROVIDER_LOGIN: AiLoginTarget = {};

/** The provider API-key env vars that connect without a prompt. */
export const AI_ENV_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"] as const;

export interface AiConnectPorts extends EnsureOpencodeRuntimePort {
  /**
   * Does a usable OpenCode credential exist (auth export, auth.json or env
   * var)? Without a launcher path only an already-provisioned runtime is
   * consulted, so nothing is downloaded.
   */
  checkCredentials(
    launcherPath?: string,
  ): Promise<OpencodeProviderCredentialCheck>;
  /** Which of {@link AI_ENV_KEYS} are set — names only, never values. */
  envApiKeys(): readonly string[];
  /** Which AI tools are installed on this machine — names only. */
  detectInstalledTools(): Promise<InstalledAiTool[]>;
  /**
   * Ask which provider to connect when nothing was detected. Resolves to
   * `undefined` when the user cancels.
   */
  chooseProvider(input: {
    copilot: boolean;
  }): Promise<AiLoginTarget | undefined>;
  /**
   * Run `opencode auth login` for `target`, attached to the terminal.
   * Resolves once the user finishes (or quits) it; throws on a
   * non-interactive terminal or a non-zero exit.
   */
  runAuthLogin(launcherPath: string, target: AiLoginTarget): Promise<void>;
}

export type EnsureAiConnectedResult =
  | { status: "connected"; providers: readonly string[] }
  | { status: "not-connected" };

export const CONNECT_HEADER_LINES: readonly string[] = [
  "Connect your AI",
  "Scarn runs pipeline steps and the designer on OpenCode, which needs its own connection to a model.",
];

export const CONNECT_CODEX_LINE =
  "You have Codex. Opening OpenAI's “Sign in with ChatGPT” so your ChatGPT " +
  "subscription runs your pipelines — approve it in the browser.";

export const CONNECT_CLAUDE_LINE =
  "You have Claude Code. Paste an Anthropic API key from " +
  "console.anthropic.com — a Claude Pro/Max subscription can't be used here.";

export const CONNECT_HANDOFF_LINE = "Opening the provider connection…";

export const AI_NOT_CONNECTED_LINE = "No AI provider connected";

export const NON_INTERACTIVE_AI_LINE =
  "Connecting an AI provider needs an interactive terminal.";

export const CONNECT_LATER_LINE =
  "Connect one later: run `scarn init` again in a terminal, or export " +
  "OPENAI_API_KEY or ANTHROPIC_API_KEY.";

export const CONNECT_DID_NOT_COMPLETE_MESSAGE =
  "No AI provider was connected. Run `scarn pipelines design` again to " +
  "retry, or export a provider API key such as OPENAI_API_KEY or " +
  "ANTHROPIC_API_KEY first.";

/** The provider-choice prompt's options, OpenAI first. */
export function buildProviderChoices(input: { copilot: boolean }): {
  value: AiLoginTarget;
  label: string;
  hint?: string;
}[] {
  return [
    {
      value: OPENAI_CHATGPT_LOGIN,
      label: "OpenAI",
      hint: "sign in with ChatGPT",
    },
    {
      value: ANTHROPIC_API_KEY_LOGIN,
      label: "Anthropic",
      hint: "paste an API key",
    },
    ...(input.copilot
      ? [
          {
            value: COPILOT_LOGIN,
            label: "GitHub Copilot",
            hint: "sign in with GitHub",
          },
        ]
      : []),
    { value: ANY_PROVIDER_LOGIN, label: "Another provider…" },
  ];
}

/** The real {@link AiConnectPorts.chooseProvider}: a clack select. */
export async function promptProviderChoice(input: {
  copilot: boolean;
}): Promise<AiLoginTarget | undefined> {
  const answer = await clack.select<AiLoginTarget>({
    message: "Which AI should Scarn use?",
    options: buildProviderChoices(input),
  });
  return clack.isCancel(answer) ? undefined : answer;
}

/** Read {@link AI_ENV_KEYS} from an env record — names of the set ones only. */
export function readEnvApiKeys(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return AI_ENV_KEYS.filter((name) => (env[name] ?? "").trim().length > 0);
}

/**
 * Pick the login for what's installed, per the order above. `undefined` means
 * nothing was detected and the user should be asked.
 */
export function detectedLoginTarget(
  detected: readonly InstalledAiTool[],
): { target: AiLoginTarget; line: string } | undefined {
  if (detected.includes("codex")) {
    return { target: OPENAI_CHATGPT_LOGIN, line: CONNECT_CODEX_LINE };
  }
  if (detected.includes("claude")) {
    return { target: ANTHROPIC_API_KEY_LOGIN, line: CONNECT_CLAUDE_LINE };
  }
  return undefined;
}

export async function ensureAiConnected(input: {
  interactive: boolean;
  reporter: BaseReporter;
  ports: AiConnectPorts;
  /** An already-provisioned launcher; otherwise provisioned only to log in. */
  launcherPath?: string | undefined;
  /** Title of the reporter block reopened after the login hands back the tty. */
  resumeTitle: string;
  onNotConnected: "fail" | "continue";
}): Promise<EnsureAiConnectedResult> {
  const { reporter, ports } = input;

  const check = await ports.checkCredentials(input.launcherPath);
  if (check.ok) {
    reporter.success(providerReadyLine(check.providers, ports.envApiKeys()));
    return { status: "connected", providers: check.providers };
  }

  if (!input.interactive) {
    return notConnected(input, NON_INTERACTIVE_AI_LINE);
  }

  const detected = await ports.detectInstalledTools();
  captureMilestone(AnalyticsEvents.CliProviderConnectStarted, { detected });
  for (const line of CONNECT_HEADER_LINES) {
    reporter.info(line);
  }

  const fromDetection = detectedLoginTarget(detected);
  let target: AiLoginTarget | undefined;
  if (fromDetection === undefined) {
    target = await ports.chooseProvider({
      copilot: detected.includes("copilot"),
    });
  } else {
    reporter.info(fromDetection.line);
    target = fromDetection.target;
  }
  if (target === undefined) {
    return notConnected(input);
  }

  const launcherPath = input.launcherPath ?? (await ports.ensureRuntime());

  // The clack block must close before the attached child owns the tty.
  reporter.finish(CONNECT_HANDOFF_LINE);
  try {
    await ports.runAuthLogin(launcherPath, target);
  } catch (error) {
    if (input.onNotConnected === "fail") {
      throw error;
    }
    reporter.start(input.resumeTitle);
    reporter.warn(error instanceof Error ? error.message : String(error));
    return notConnected(input);
  }
  reporter.start(input.resumeTitle);

  const recheck = await ports.checkCredentials(launcherPath);
  if (!recheck.ok) {
    return notConnected(input);
  }
  reporter.success(providerReadyLine(recheck.providers, []));
  captureMilestone(AnalyticsEvents.CliProviderConnectCompleted, {
    providers: recheck.providers,
  });
  return { status: "connected", providers: recheck.providers };
}

function notConnected(
  input: {
    reporter: BaseReporter;
    onNotConnected: "fail" | "continue";
  },
  reason?: string,
): EnsureAiConnectedResult {
  if (input.onNotConnected === "fail") {
    throw new CliError(
      "opencode_login_failed",
      CONNECT_DID_NOT_COMPLETE_MESSAGE,
    );
  }
  input.reporter.warn(AI_NOT_CONNECTED_LINE);
  if (reason !== undefined) {
    input.reporter.info(reason);
  }
  input.reporter.info(CONNECT_LATER_LINE);
  return { status: "not-connected" };
}

/** The real {@link AiConnectPorts}, minus `ensureRuntime` (each caller owns its own). */
export function createAiConnectPorts(): Omit<AiConnectPorts, "ensureRuntime"> {
  return {
    checkCredentials: (launcherPath) =>
      checkOpencodeProviderCredentials({ launcherPath }),
    envApiKeys: () => readEnvApiKeys(),
    detectInstalledTools: () => detectInstalledAiTools({}),
    chooseProvider: promptProviderChoice,
    runAuthLogin: runOpencodeAuthLogin,
  };
}

/**
 * The real {@link AiConnectPorts.runAuthLogin}: `opencode auth login`
 * attached to the user's terminal.
 */
export async function runOpencodeAuthLogin(
  launcherPath: string,
  target: AiLoginTarget,
): Promise<void> {
  assertInteractiveTerminal();
  const result = await launchOpencodeAuthLogin({
    launcherPath,
    integration: target.integration,
    method: target.method,
    cwd: process.cwd(),
  });
  if (hasFailedExitCode(result)) {
    throw new CliError(
      "opencode_login_failed",
      `\`opencode auth login\` exited with code ${String(result.exitCode)}.`,
    );
  }
}

function providerReadyLine(
  providers: readonly string[],
  envKeys: readonly string[],
): string {
  const ready = `AI provider ready (${providers.join(", ")})`;
  return envKeys.length > 0
    ? `${ready} — using ${envKeys.join(" and ")} from your environment`
    : ready;
}
