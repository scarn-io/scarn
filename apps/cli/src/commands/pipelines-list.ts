import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import {
  createPipelineDefinitionsClient,
  PipelineDefinitionsApiError,
} from "@scarn/sdk/definitions/pipelines";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import {
  connectProject,
  withProjectOptions,
  type ProjectArguments,
} from "../lib/connect-project";
import {
  withOutputOptions,
  writeJson,
  writeText,
  type OutputArguments,
} from "../lib/output";
import { PROJECT_ACTIONS } from "../lib/resolve-project-ref";
import { formatSetupOwner } from "../lib/setup-owner";

/**
 * `scarn pipelines list`: the project's pipelines with their active version
 * and who owns each, git or a setup.
 */

export type PipelineListItem = Awaited<
  ReturnType<
    ReturnType<typeof createPipelineDefinitionsClient>["listByProjectId"]
  >
>[number];

/** One line per pipeline: key, active version, owner and title. */
export function formatPipelineList(
  pipelines: readonly PipelineListItem[],
): string {
  if (pipelines.length === 0) return "No pipelines in this project.";
  const lines = [`Pipelines (${String(pipelines.length)})`];
  for (const pipeline of pipelines) {
    const version =
      pipeline.currentVersion === null
        ? "unpublished"
        : `v${String(pipeline.currentVersion.version)}`;
    const title = pipeline.name === pipeline.key ? "" : `  ${pipeline.name}`;
    lines.push(
      `  ${pipeline.key}  ${version}  ${formatSetupOwner(pipeline.setup)}${title}`,
    );
  }
  return lines.join("\n");
}

type ListArguments = ProjectArguments & OutputArguments;

export const listCommand: CommandModule<object, ListArguments> = {
  command: "list",
  describe: "List the project's pipelines with their active version and owner",
  builder: (argv: Argv<object>) => withOutputOptions(withProjectOptions(argv)),
  handler: (args: ArgumentsCamelCase<ListArguments>) =>
    withReporter("pipelines-list", async () => {
      const { baseUrl, fetch, projectId } = await connectProject(
        args,
        PROJECT_ACTIONS.inspect,
      );
      let pipelines: PipelineListItem[];
      try {
        pipelines = await createPipelineDefinitionsClient(baseUrl, {
          fetch,
        }).listByProjectId(projectId);
      } catch (error) {
        if (error instanceof PipelineDefinitionsApiError) {
          throw new CliError(
            "pipeline_list_failed",
            `Could not list pipelines: ${error.message}`,
            { cause: error },
          );
        }
        throw error;
      }
      const shown =
        args.limit === undefined ? pipelines : pipelines.slice(0, args.limit);
      if (args.json) writeJson(shown);
      else writeText(formatPipelineList(shown));
    }),
};
