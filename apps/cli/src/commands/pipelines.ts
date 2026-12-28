import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import {
  detectPipelineRuntime,
  loadAuthenticatedSession,
  PIPELINE_BUILDER_DIR,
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
  validateCommand,
} from "./pipelines-documents";
import { listCommand } from "./pipelines-list";
import { showCommand } from "./pipelines-show";
import { studioCommand } from "./pipelines-studio";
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
import { connectApi } from "../lib/cli-api-client";
import { createConnectionsApi } from "../lib/connections-api";
import { pushConnectorsSection } from "../lib/push-connectors-report";
import {
  assertNoPushConnectionProblems,
  pushConnectionReport,
} from "../lib/push-connection-status";
import {
  readPushedConnectors,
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
    const pushedConnectors = readPushedConnectors(resultPath);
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
    if (pushedConnectors !== null) {
      const section = await pushConnectorsSection(pushedConnectors, async () =>
        createConnectionsApi((await connectApi(baseUrl)).client).listConnectors(
          projectId,
        ),
      );
      if (section.length > 0) reporter.info(section.join("\n"));
    }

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
      .command(buildCommand)
      .command(validateCommand)
      .command(publishCommand)
      .command(activateCommand)
      .command(runCommand)
      .command(listCommand)
      .command(showCommand)
      .demandCommand(1, "A pipelines command is required."),
  handler: () => undefined,
};
