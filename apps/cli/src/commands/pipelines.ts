import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as clack from "@clack/prompts";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import {
  detectPipelineRuntime,
  listExistingPipelineBuilderFiles,
  loadAuthenticatedSession,
  PIPELINE_BUILDER_DIR,
  pullPipelineDefinitions,
  resolveScarnBaseUrl,
  scaffoldPipelineBuilderDirectory,
  STARTER_PIPELINE_FILENAME,
  STARTER_PIPELINE_JSON_FILENAME,
} from "@scarn/worker";
import { version as CLI_VERSION } from "../../package.json";
import { buildCommand } from "./pipelines-build";
import { designCommand } from "./pipelines-design";
import {
  activateCommand,
  publishCommand,
  runCommand,
  runPullDocument,
  validateCommand,
} from "./pipelines-documents";
import { showCommand } from "./pipelines-show";
import { studioCommand } from "./pipelines-studio";
import { connectApi } from "../lib/cli-api-client";
import { withReporter } from "../lib/command-output";
import {
  captureMilestone,
  shutdownTelemetry,
  syncIdentityFromDisk,
} from "../lib/telemetry";
import {
  PUSH_SCRIPT_FILENAME,
  PUSH_SCRIPT_TEMPLATE,
} from "../templates/push-script";
import { CliError } from "../lib/cli-error";
import { createManagedConnectionsAdapters } from "../lib/design-managed-connections-adapters";
import {
  assertNoPushConnectionProblems,
  pushConnectionReport,
} from "../lib/push-connection-status";
import {
  readPushedMcpServers,
  readPushWarnings,
  resolvePushedMcpServerUrlsInRepo,
} from "../lib/push-mcp-server-urls";
import {
  NO_PROJECT_MESSAGE,
  pickProjectRef,
  PROJECT_ACTIONS,
  resolveCliProjectRef,
} from "../lib/resolve-project-ref";

// init

const runInit = (): Promise<void> =>
  withReporter("pipelines-init", ({ reporter, logger }) => {
    if (!existsSync(join(process.cwd(), ".git"))) {
      throw new Error(
        "`scarn pipelines init` must be run from the root of a git repository. Navigate to your repo root and try again.",
      );
    }

    const dir = join(process.cwd(), PIPELINE_BUILDER_DIR);
    const result = scaffoldPipelineBuilderDirectory(dir, CLI_VERSION);

    for (const file of result.created) {
      reporter.success(`Created ${file}`);
    }
    for (const file of result.skipped) {
      reporter.warn(`Skipped ${file} (already exists)`);
    }

    logger.info(
      { dir, created: result.created, skipped: result.skipped },
      "Pipeline builder scaffolded",
    );

    reporter.info(
      `Pipeline builder scaffolded at ${PIPELINE_BUILDER_DIR}. Next steps:
  1. cd ${PIPELINE_BUILDER_DIR} && npm install   (or bun install)
  2. open ${STARTER_PIPELINE_FILENAME} — the default bug pipeline; adapt its URL, tools and test runner
  3. scarn pipelines push       (uploads the steps)
  4. scarn pipelines build      (writes ${STARTER_PIPELINE_JSON_FILENAME})
  5. scarn pipelines publish ${STARTER_PIPELINE_JSON_FILENAME}
  6. create a work item, then run \`scarn work\` and watch it advance`,
    );
  });

const initCommand: CommandModule<object, object> = {
  command: "init",
  describe: `Scaffold ${PIPELINE_BUILDER_DIR} with an example pipeline`,
  builder: (argv) => argv,
  handler: runInit,
};

// push

interface PushArguments {
  project: string | undefined;
  baseUrl: string | undefined;
}

const runPush = (args: ArgumentsCamelCase<PushArguments>): Promise<void> =>
  withReporter("pipelines-push", async ({ reporter, logger }) => {
    const baseUrl = resolveScarnBaseUrl(args.baseUrl);

    const projectRef = await pickProjectRef(args.project);
    if (!projectRef) {
      throw new CliError("no_project_id", NO_PROJECT_MESSAGE);
    }

    const authenticated = await loadAuthenticatedSession(baseUrl);
    if (!authenticated) {
      throw new CliError(
        "not_signed_in_noninteractive",
        `Not signed in to ${baseUrl}. Run \`scarn auth login\` first.`,
      );
    }
    syncIdentityFromDisk(baseUrl);

    const { id: projectId } = await resolveCliProjectRef({
      baseUrl,
      ref: projectRef,
      action: PROJECT_ACTIONS.push,
    });

    const dir = join(process.cwd(), PIPELINE_BUILDER_DIR);

    if (!existsSync(dir)) {
      throw new CliError(
        "push_failed",
        `Pipeline builder directory not found at ${PIPELINE_BUILDER_DIR}. ` +
          "Run `scarn pipelines init` first.",
      );
    }

    // Without node_modules, the user's pipeline files can't import @scarn/sdk
    // (or anything else). Bail with a clear hint before we even pick a runtime.
    if (!existsSync(join(dir, "node_modules", "@scarn", "sdk"))) {
      throw new CliError(
        "push_failed",
        `Missing dependencies in ${PIPELINE_BUILDER_DIR}. ` +
          "Run `bun install` / `npm install` / `pnpm install` / `yarn install` " +
          "inside that directory first.",
      );
    }

    const detected = detectPipelineRuntime(dir);
    if (!detected.ok) {
      throw new CliError("push_failed", detected.message);
    }
    const { runtime } = detected;

    // Overwrite the script every push so the user never runs a stale version.
    const scriptPath = join(dir, PUSH_SCRIPT_FILENAME);
    writeFileSync(scriptPath, PUSH_SCRIPT_TEMPLATE, "utf8");

    logger.info(
      { runtime: runtime.kind, script: PUSH_SCRIPT_FILENAME },
      `Running ${runtime.kind} on ${PUSH_SCRIPT_FILENAME}…`,
    );

    // The script reads auth from the same file the CLI writes, and the project
    // from .scarn/scarn.jsonc — both already resolved above to fail fast.
    // We forward the resolved id via env vars so the script skips its own lookup
    // and a positional project still takes effect. SCARN_ACCESS_TOKEN is the
    // session token: the script mints its own API tokens from it, sharing
    // `~/.scarn/api-tokens.jsonc` with this process.
    const resultDir = mkdtempSync(join(tmpdir(), "scarn-push-"));
    const resultPath = join(resultDir, "result.json");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SCARN_PROJECT_ID: projectId,
      SCARN_BASE_URL: baseUrl,
      SCARN_ACCESS_TOKEN: authenticated.profile.accessToken,
      SCARN_PUSH_RESULT_PATH: resultPath,
    };

    const task = reporter.startActivity(
      `Running ${runtime.kind} on ${PUSH_SCRIPT_FILENAME}…`,
    );

    const exitCode = await new Promise<number>((resolvePromise) => {
      const child = spawn(
        runtime.command,
        [...runtime.args, PUSH_SCRIPT_FILENAME],
        { cwd: dir, stdio: "inherit", env },
      );
      child.on("error", (err: Error) => {
        logger.error({ err }, `Failed to start ${runtime.command}.`);
        resolvePromise(1);
      });
      child.on("exit", (code: number | null) => {
        resolvePromise(code ?? 1);
      });
    });
    const pushedMcpServers = readPushedMcpServers(resultPath);
    const pushWarnings = readPushWarnings(resultPath);
    rmSync(resultDir, { recursive: true, force: true });

    if (exitCode !== 0) {
      task.fail(`Push failed (exit ${String(exitCode)})`);
      // Passthrough the child's exact exit code (deliberate exit-code
      // passthrough; not forced to 1). Captured and delivered explicitly
      // first: `process.exit` bypasses `run()` in `cli.ts`, which normally
      // does both.
      captureMilestone(AnalyticsEvents.CliCommandFailed, {
        command: "pipelines push",
        code: "push_failed",
      });
      await shutdownTelemetry();
      process.exit(exitCode);
    }

    task.succeed("Pushed environments, steps, built pipelines and automations");
    captureMilestone(AnalyticsEvents.CliPipelinePushed);
    for (const warning of pushWarnings) reporter.warn(warning);

    const report = await pushConnectionReport({
      baseUrl,
      projectId,
      servers: await resolvePushedMcpServerUrlsInRepo(
        pushedMcpServers,
        process.cwd(),
      ),
      ports: createManagedConnectionsAdapters(),
    });
    for (const line of report.status.concat(report.warnings))
      reporter.warn(line);
    assertNoPushConnectionProblems(report);
  });

const pushCommand: CommandModule<object, PushArguments> = {
  command: "push [project]",
  describe: `Push the environments, steps, and the built pipeline and automation JSON in ${PIPELINE_BUILDER_DIR} to the server`,
  builder: (argv: Argv<object>) =>
    argv
      .positional("project", {
        describe:
          'The project to push pipelines to, as owner/slug (defaults to "project" in .scarn/scarn.jsonc)',
        type: "string",
      })
      .option("baseUrl", {
        alias: "base-url",
        type: "string",
        describe: "Scarn API URL",
      }),
  handler: runPush,
};

// pull

async function confirmOverwrite(files: string[]): Promise<boolean> {
  if (files.length === 0) return true;

  // clack prompts need a TTY; off-TTY, proceed (the server is the source of
  // truth for pull) rather than hang.
  if (!process.stdin.isTTY) return true;

  const list = files.map((f) => `  - ${f}`).join("\n");
  const answer = await clack.confirm({
    message: `The following files will be overwritten:\n${list}\n\nContinue?`,
    initialValue: true,
  });

  // Treat cancellation as "no" so the existing "Pull cancelled." path runs.
  if (clack.isCancel(answer)) return false;
  return answer;
}

interface PullArguments {
  project: string | undefined;
  baseUrl: string | undefined;
  key: string | undefined;
  version: number | undefined;
  out: string | undefined;
}

const runPull = (args: ArgumentsCamelCase<PullArguments>): Promise<void> =>
  args.key === undefined
    ? runPullBuilderDirectory(args)
    : runPullDocument({ ...args, key: args.key });

const runPullBuilderDirectory = (
  args: ArgumentsCamelCase<PullArguments>,
): Promise<void> =>
  withReporter("pipelines-pull", async ({ reporter, logger }) => {
    const baseUrl = resolveScarnBaseUrl(args.baseUrl);

    const projectRef = await pickProjectRef(args.project);
    if (!projectRef) {
      throw new CliError("no_project_id", NO_PROJECT_MESSAGE);
    }

    const api = await connectApi(baseUrl);

    const { id: projectId } = await resolveCliProjectRef({
      baseUrl,
      ref: projectRef,
      action: PROJECT_ACTIONS.pull,
    });

    const dir = join(process.cwd(), PIPELINE_BUILDER_DIR);

    const existingFiles = listExistingPipelineBuilderFiles(dir);
    const confirmed = await confirmOverwrite(existingFiles);
    if (!confirmed) {
      reporter.info("Pull cancelled.");
      return;
    }

    const result = await pullPipelineDefinitions({
      projectId,
      baseUrl,
      fetch: api.fetch,
      logger,
      dir,
      sdkVersion: CLI_VERSION,
    });

    if (result.stepFiles === 0 && result.pipelineFiles === 0) return;

    const freshlyScaffolded = existingFiles.length === 0;
    if (freshlyScaffolded) {
      reporter.info(
        `Run \`npm install\` or \`bun install\` inside ${PIPELINE_BUILDER_DIR} to install dependencies.`,
      );
    }

    reporter.success(
      `Pull complete. ${String(result.pipelineFiles)} pipeline document(s), ${String(result.stepFiles)} step file(s).`,
    );
  });

const pullCommand: CommandModule<object, PullArguments> = {
  command: "pull [project]",
  describe: `Pull pipeline and step definitions from the server into ${PIPELINE_BUILDER_DIR}, or one pipeline document with --key`,
  builder: (argv: Argv<object>) =>
    argv
      .version(false)
      .positional("project", {
        describe:
          'The project to pull pipelines from, as owner/slug (defaults to "project" in .scarn/scarn.jsonc)',
        type: "string",
      })
      .option("baseUrl", {
        alias: "base-url",
        type: "string",
        describe: "Scarn API URL",
      })
      .option("key", {
        type: "string",
        describe:
          "Pull only this pipeline's JSON document, into <key>.json in the current directory",
      })
      .option("version", {
        type: "number",
        describe:
          "With --key: pull this published version instead of the active one",
      })
      .option("out", {
        type: "string",
        describe: "With --key: the file to write (defaults to <key>.json)",
      })
      .check((argv) =>
        argv.key === undefined &&
        (argv.version !== undefined || argv.out !== undefined)
          ? "--version and --out require --key."
          : true,
      ),
  handler: runPull,
};

// parent

export const pipelinesCommand: CommandModule<object, object> = {
  command: "pipelines <command>",
  describe: "Manage pipeline definitions",
  builder: (argv) =>
    argv
      .command(initCommand)
      .command(designCommand)
      .command(studioCommand)
      .command(pushCommand)
      .command(pullCommand)
      .command(buildCommand)
      .command(validateCommand)
      .command(publishCommand)
      .command(activateCommand)
      .command(runCommand)
      .command(showCommand)
      .demandCommand(1, "A pipelines command is required."),
  handler: () => undefined,
};
