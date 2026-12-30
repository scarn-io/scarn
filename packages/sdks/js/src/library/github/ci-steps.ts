/**
 * The three code steps of the `scarn/github-ci` entry: create the check run,
 * run the commands on the commit, complete the check run. They are exported
 * from `@scarn/sdk/library/github` because an installed entry's code steps are
 * rebuilt on the worker by calling their factory with the same options.
 */
import { z } from "zod";
import { githubApp } from "../../connectors/connector-catalog";
import { managedRuntimeIdSchema } from "../../managed-runtimes";
import type { McpToolContentResult } from "../../pipelines/types";
import { defineCodeStep } from "../../steps/define-code-step";
import { Repo } from "../../steps/repo";
import { Runtime } from "../../steps/runtime";
import { tagStepPackageFactory } from "../package-factory";
import { runCiCommands } from "./ci-commands";
import {
  checkSummary,
  passedSummary,
  type CheckConclusion,
} from "./ci-summary";

const MODULE = "library/github";

/** Where the commands run, as plain JSON; a code step runs in no other runtime. */
export const githubCiRuntimeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("devcontainer"),
    /** Repo-relative path of the `devcontainer.json`, when not the default. */
    config: z.string().min(1).optional(),
  }),
  z.strictObject({
    kind: z.literal("managed"),
    id: managedRuntimeIdSchema,
  }),
]);

export type GitHubCiRuntime = z.infer<typeof githubCiRuntimeSchema>;

export type GitHubCiCreateCheckOptions = {
  /** The step's key. */
  readonly key: string;
  /** The check's name on GitHub. */
  readonly checkName: string;
};

export type GitHubCiRunCommandsOptions = {
  /** The step's key. */
  readonly key: string;
  /** Shell commands, run in order with `sh -e`. */
  readonly commands: readonly string[];
  readonly runtime: GitHubCiRuntime;
};

export type GitHubCiCompleteCheckOptions = {
  /** The step's key. */
  readonly key: string;
};

const createdCheckRun = z.object({ id: z.int() });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The new check run's id. The connector answers with text: a request and
 * status line, a blank line, then GitHub's JSON.
 */
function checkRunIdOf(result: McpToolContentResult): number {
  for (const block of result.content) {
    const text = block.type === "text" ? block["text"] : undefined;
    if (typeof text !== "string") continue;
    const parsed = createdCheckRun.safeParse(
      parseJson(text.slice(text.indexOf("\n\n") + 1)),
    );
    if (parsed.success) return parsed.data.id;
  }
  throw new Error("GitHub's answer to create_check_run holds no check run id.");
}

/** Creates the commit's check run, `in_progress`, linked to this run. */
export function githubCiCreateCheck(options: GitHubCiCreateCheckOptions) {
  const step = defineCodeStep({
    key: options.key,
    name: "Create check",
    description: "Creates the commit's check run on GitHub, in progress.",
    connectors: { github: githubApp },
    inputSchema: z.object({
      owner: z.string(),
      repo: z.string(),
      sha: z.string(),
    }),
    resultSchema: z.object({ checkRunId: z.int() }),
    fn: async ({ owner, repo, sha }, ctx) => {
      const { taskRunUrl } = ctx.run;
      const created = await ctx.connectors.github.createCheckRun({
        owner,
        repo,
        body: {
          name: options.checkName,
          head_sha: sha,
          status: "in_progress",
          ...(taskRunUrl === null ? {} : { details_url: taskRunUrl }),
        },
      });
      return { checkRunId: checkRunIdOf(created) };
    },
  });
  return tagStepPackageFactory(step, {
    module: MODULE,
    factory: "githubCiCreateCheck",
    options,
  });
}

function runtimeOf(runtime: GitHubCiRuntime) {
  return runtime.kind === "managed"
    ? Runtime.managed[runtime.id]()
    : Runtime.devcontainer(
        runtime.config === undefined ? undefined : { config: runtime.config },
      );
}

/** Checks out the commit and runs the commands on it; fails at the first that does. */
export function githubCiRunCommands(options: GitHubCiRunCommandsOptions) {
  const step = defineCodeStep({
    key: options.key,
    name: "Run commands",
    description: "Runs the CI commands on the commit.",
    environment: { runtime: runtimeOf(options.runtime) },
    repo: ({ input }) => Repo.commit(input.sha),
    inputSchema: z.object({ sha: z.string() }),
    resultSchema: z.object({ summary: z.string() }),
    fn: async ({ sha }, { artifactsDir }) => {
      await runCiCommands({ commands: options.commands, sha, artifactsDir });
      return { summary: passedSummary(options.commands) };
    },
  });
  return tagStepPackageFactory(step, {
    module: MODULE,
    factory: "githubCiRunCommands",
    options,
  });
}

const conclusionSchema = z.enum(["success", "failure", "timed_out"]);

const TITLES: Record<CheckConclusion, string> = {
  success: "All commands passed",
  failure: "CI failed",
  timed_out: "CI timed out",
};

/**
 * Completes the check run. `message` is the success summary or the raw message
 * of the error that ended the run; `checkSummary` turns it into the summary.
 */
export function githubCiCompleteCheck(options: GitHubCiCompleteCheckOptions) {
  const step = defineCodeStep({
    key: options.key,
    name: "Complete check",
    description: "Completes the commit's check run with the result.",
    connectors: { github: githubApp },
    inputSchema: z.object({
      owner: z.string(),
      repo: z.string(),
      sha: z.string(),
      checkRunId: z.int(),
      conclusion: conclusionSchema,
      message: z.string(),
    }),
    resultSchema: z.object({ conclusion: conclusionSchema }),
    fn: async (input, ctx) => {
      await ctx.connectors.github.updateCheckRun({
        owner: input.owner,
        repo: input.repo,
        check_run_id: input.checkRunId,
        body: {
          conclusion: input.conclusion,
          output: {
            title: TITLES[input.conclusion],
            summary: checkSummary(input),
          },
        },
      });
      return { conclusion: input.conclusion };
    },
  });
  return tagStepPackageFactory(step, {
    module: MODULE,
    factory: "githubCiCompleteCheck",
    options,
  });
}
