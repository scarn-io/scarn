import { hostname } from "node:os";
import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import type { createScarnClient } from "@scarn/sdk";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import { resolveScarnAppUrl } from "@scarn/sdk/defaults";
import {
  completeProjectHandoff,
  hasDevcontainer,
  localConfigSetup,
  readProjectConfig,
  resolveScarnBaseUrl,
  resolveGitRepository,
  verifyRequirements,
} from "@scarn/worker";
import { openBrowser } from "../auth/browser";
import { buildProjectsNewUrl } from "../lib/build-projects-new-url";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import { buildPipelineBuilderUrl } from "../lib/init-builder-link";
import { reportDevcontainerStatus } from "../lib/init-devcontainer-notice";
import {
  buildProjectAutocreatePorts,
  tryAutocreateGitHubProject,
  type ProjectAutocreatePorts,
  type ProjectAutocreateSkipReason,
} from "../lib/init-project-autocreate";
import {
  buildProjectCreatePorts,
  tryCreateProjectFromGitUrl,
  type ProjectCreatePorts,
} from "../lib/init-project-create";
import { runInitWorkerStep } from "../lib/init-worker-step";
import { nextHint, writeText } from "../lib/output";
import {
  runProjectHandoff,
  type ProjectHandoffPorts,
} from "../lib/init-project-handoff";
import {
  reportResolvedRepository,
  warnAboutStrayProjectConfig,
  type ResolvedRepository,
} from "../lib/init-repository-resolution";
import { ensureDesignRuntime } from "../lib/design-runtime";
import {
  createAiConnectPorts,
  ensureAiConnected,
  type AiConnectPorts,
  type EnsureAiConnectedResult,
} from "../lib/ensure-ai-connected";
import { listenForEnter } from "../lib/listen-for-enter";
import { captureMilestone, syncIdentityFromDisk } from "../lib/telemetry";
import type { BaseReporter } from "../lib/reporter-types";
import { startWorkerForProject } from "./work";
import { createSignInPorts, ensureSignedIn } from "../lib/ensure-signed-in";

/**
 * `scarn init` — everything a repository needs before pipelines exist:
 * requirements, global config, and the project record in
 * `.scarn/scarn.jsonc`. It writes no analysis of the repository: the
 * pipeline designer orients itself by reading the repository directly.
 *
 * The very first thing it does — before auth or project-matching — is
 * resolve the real repo root and `origin` remote by walking up from the
 * current directory, and print both (with any credential stripped from the
 * remote). That root is then threaded explicitly through every step that
 * touches the filesystem — the project config, the devcontainer check, and
 * the designer — so `init` behaves the same from any subdirectory of a repo
 * (including inside a submodule). See `lib/init-repository-resolution.ts` and
 * `resolveGitRepository` in `@scarn/worker`.
 *
 * Signing in to Scarn heals the same way: a missing or no-longer-valid
 * session runs the device login inline in an interactive terminal, and only a
 * non-interactive one stops with "run `scarn auth login`". See
 * `lib/ensure-signed-in.ts`.
 *
 * After the project is linked, `init` connects the AI (`--no-ai` skips it),
 * leading with what the user already has: a provider API key in the
 * environment, Codex (OpenAI's "Sign in with ChatGPT") or Claude Code (an
 * Anthropic API key). The check itself downloads nothing; the runtime is
 * provisioned only when a login actually runs. It never fails `init`: a
 * declined or cancelled connection, or a non-interactive terminal, reports
 * how to connect later and carries on. See `lib/ensure-ai-connected.ts`,
 * shared with the `pipelines design` preflight.
 *
 * When project-matching finds no project for the resolved repo, `init` first
 * offers to create one through the API from the GitHub repo, when one of the
 * user's GitHub App installations covers it (`lib/init-project-autocreate.ts`).
 * When that path doesn't apply — any other remote, or a GitHub repo no
 * installation covers — it offers to create the project from the plain remote
 * URL (`lib/init-project-create.ts`). A non-interactive terminal, a declined
 * prompt or an API error falls back to opening `/projects/new` (pre-filled
 * from the resolved repo) and polling until the project exists
 * (`lib/init-project-handoff.ts`, #141).
 *
 * A missing devcontainer is reported, not enforced — see
 * `lib/init-devcontainer-notice.ts`.
 *
 * Once the AI step is done, `init` starts the background worker for the
 * project — the `scarn work` path — and names the machine it runs on
 * (`--no-worker` skips it; see `lib/init-worker-step.ts`). It starts in a
 * non-interactive terminal too, as `scarn work` does.
 *
 * It deliberately does NOT create any pipeline, and no longer launches the
 * designer: it ends on a link to the project's pipeline builder on the web
 * (`lib/init-builder-link.ts`). `scarn pipelines design` keeps working on its
 * own.
 */

function multipleProjectsMatchMessage(
  matchCount: number,
  projectName: string,
): string {
  return `${String(matchCount)} projects match this repo; using ${projectName}.`;
}

/** The I/O of linking a repository to a project, beyond the API client. */
export interface LinkProjectPorts {
  autocreate: ProjectAutocreatePorts;
  create: ProjectCreatePorts;
  handoff: Omit<ProjectHandoffPorts, "checkForProject">;
}

/**
 * Autocreate misses that leave the plain-`gitUrl` create worth offering. A
 * declined prompt, an API error (which already said "finishing in the
 * browser"), or a non-interactive terminal go straight to the browser
 * hand-off instead.
 */
const CREATE_FROM_GIT_URL_AFTER = new Set<ProjectAutocreateSkipReason>([
  "not-github",
  "github-app-not-configured",
  "repo-not-installed",
]);

function buildLinkProjectPorts(input: {
  client: ReturnType<typeof createScarnClient>;
  repoRoot: string;
}): LinkProjectPorts {
  return {
    autocreate: buildProjectAutocreatePorts(input),
    create: buildProjectCreatePorts(input),
    handoff: {
      openBrowser,
      startCheckTrigger: listenForEnter,
      now: Date.now,
    },
  };
}

/**
 * Make sure `<repoRoot>/.scarn/scarn.jsonc` names this repository's
 * project: keep an existing config, link a matching project, or — when there
 * is none — create one through the API and fall back to the browser hand-off.
 * Exported so the whole ladder is testable against a fake client.
 */
export async function linkInitProject(input: {
  appUrl: string;
  interactive: boolean;
  reporter: BaseReporter;
  client: ReturnType<typeof createScarnClient>;
  repo: ResolvedRepository;
  ports: LinkProjectPorts;
}): Promise<void> {
  const { appUrl, interactive, reporter, client, repo, ports } = input;

  const task = reporter.startActivity("Configuring project…");
  // The remaining steps are idempotent either way, so a re-run still checks
  // the devcontainer and offers the handoff instead of exiting silently.
  const setupResult = await localConfigSetup({
    client,
    rootDir: repo.repoRoot,
  });

  if (setupResult.status !== "handoff-required") {
    task.succeed("Project configured");
    if (setupResult.status === "matched" && setupResult.matchCount > 1) {
      reporter.info(
        multipleProjectsMatchMessage(
          setupResult.matchCount,
          setupResult.projectName,
        ),
      );
    }
    captureMilestone(AnalyticsEvents.CliProjectLinked, { linked: "existing" });
    return;
  }

  task.succeed("No project found for this repository yet");

  const autocreated = await tryAutocreateGitHubProject({
    interactive,
    reporter,
    appUrl,
    remoteUrl: setupResult.gitUrl,
    suggestedName: setupResult.suggestedName,
    ports: ports.autocreate,
  });
  if (autocreated.status === "created") {
    captureMilestone(AnalyticsEvents.CliProjectLinked, {
      linked: "new",
      via: "api",
    });
    return;
  }

  if (CREATE_FROM_GIT_URL_AFTER.has(autocreated.reason)) {
    const created = await tryCreateProjectFromGitUrl({
      interactive,
      reporter,
      remoteUrl: setupResult.gitUrl,
      suggestedName: setupResult.suggestedName,
      ports: ports.create,
    });
    if (created.status === "created") {
      captureMilestone(AnalyticsEvents.CliProjectLinked, {
        linked: "new",
        via: "api",
      });
      return;
    }
  }

  await runProjectHandoff({
    interactive,
    reporter,
    url: buildProjectsNewUrl({
      appUrl,
      gitUrl: setupResult.gitUrl,
      suggestedName: setupResult.suggestedName,
    }),
    ports: {
      ...ports.handoff,
      checkForProject: () =>
        completeProjectHandoff({
          client,
          gitUrl: setupResult.gitUrl,
          rootDir: repo.repoRoot,
        }),
    },
  });
  captureMilestone(AnalyticsEvents.CliProjectLinked, {
    linked: "new",
    via: "browser",
  });
}

export const INIT_TITLE = "scarn init";

export const AI_SKIPPED_LINE =
  "Skipped connecting an AI provider (--no-ai). Run `scarn init` again to connect one.";

export type InitAiStepResult = EnsureAiConnectedResult | { status: "skipped" };

/**
 * `init`'s AI step: connect a provider unless `--no-ai`. Never throws on
 * account of a missing connection — only a failed credential check or
 * runtime download does.
 */
export async function runInitAiStep(input: {
  ai: boolean;
  interactive: boolean;
  reporter: BaseReporter;
  ports: AiConnectPorts;
}): Promise<InitAiStepResult> {
  if (!input.ai) {
    input.reporter.info(AI_SKIPPED_LINE);
    return { status: "skipped" };
  }
  return ensureAiConnected({
    interactive: input.interactive,
    reporter: input.reporter,
    ports: input.ports,
    resumeTitle: INIT_TITLE,
    onNotConnected: "continue",
  });
}

interface InitArguments {
  baseUrl?: string;
  appUrl?: string;
  ai?: boolean;
  worker?: boolean;
}

function runInit(argv: ArgumentsCamelCase<InitArguments>): Promise<void> {
  return withReporter("init", async ({ reporter, logger }) => {
    const baseUrl = resolveScarnBaseUrl(argv.baseUrl);
    const appUrl = resolveScarnAppUrl({
      appUrl: argv.appUrl,
      baseUrl: argv.baseUrl,
    });
    const interactive = process.stdin.isTTY && process.stdout.isTTY;

    // A signed-in session from an earlier run gives every milestone below
    // the real userId instead of a fresh anonymous id — see
    // `syncIdentityFromDisk`.
    syncIdentityFromDisk(baseUrl);
    captureMilestone(AnalyticsEvents.CliInitStarted);

    // Resolve the real repo root and remote before anything else — including
    // auth — so a subdirectory (or submodule) walk is never silent. See #140.
    const repo = await reportResolvedRepository({
      reporter,
      ports: { resolveGitRepository: () => resolveGitRepository() },
    });
    warnAboutStrayProjectConfig({
      cwd: process.cwd(),
      repoRoot: repo.repoRoot,
      reporter,
    });

    await ensureSignedIn({
      baseUrl,
      interactive,
      reporter,
      ports: createSignInPorts({ reporter, logger }),
    });

    const t1 = reporter.startActivity("Verifying requirements…");
    let verified;
    try {
      verified = await verifyRequirements({ baseUrl });
    } catch (error) {
      t1.fail("Requirements check failed");
      throw error;
    }
    t1.succeed("Requirements verified");
    captureMilestone(AnalyticsEvents.CliRequirementsVerified);
    const { client } = verified;

    await linkInitProject({
      appUrl,
      interactive,
      reporter,
      client,
      repo,
      ports: buildLinkProjectPorts({
        client,
        repoRoot: repo.repoRoot,
      }),
    });

    await reportDevcontainerStatus({
      reporter,
      ports: { hasDevcontainer: () => hasDevcontainer(repo.repoRoot) },
    });

    const ai = await runInitAiStep({
      ai: argv.ai ?? true,
      interactive,
      reporter,
      ports: {
        ...createAiConnectPorts(),
        ensureRuntime: () => ensureDesignRuntime({ reporter }),
      },
    });

    const project = (await readProjectConfig(repo.repoRoot))?.project;
    if (project === undefined) {
      throw new CliError(
        "no_project_id",
        "The project was linked, but .scarn/scarn.jsonc names no project. Run `scarn init` again.",
      );
    }

    await runInitWorkerStep({
      worker: argv.worker ?? true,
      aiConnected: ai.status !== "not-connected",
      reporter,
      ports: {
        machineName: () => hostname(),
        startWorker: async () => {
          const { result } = await startWorkerForProject(
            {
              project,
              baseUrl: argv.baseUrl,
              concurrency: undefined,
              preserveRuntimeOnComplete: false,
              workItemId: undefined,
            },
            { cwd: repo.repoRoot },
          );
          return { error: result.error };
        },
      },
    });

    reporter.finish("Project initialized");
    writeText([
      nextHint(`Open ${buildPipelineBuilderUrl({ appUrl, project })}`),
    ]);
  });
}

const addInitOptions = (argv: Argv<object>) =>
  argv
    .option("base-url", {
      type: "string",
      describe: "Scarn API URL",
    })
    .option("app-url", {
      type: "string",
      describe:
        "Scarn web app URL for browser links (defaults to SCARN_APP_URL, then --base-url)",
    })
    .option("ai", {
      type: "boolean",
      default: true,
      describe: "Connect an AI provider for your pipelines (--no-ai to skip)",
    })
    .option("worker", {
      type: "boolean",
      default: true,
      describe:
        "Start the background worker for this project (--no-worker to skip)",
    });

export const initCommand: CommandModule = {
  command: "init",
  describe: "Initialize scarn globally and for the current project",
  builder: addInitOptions,
  handler: runInit,
};
