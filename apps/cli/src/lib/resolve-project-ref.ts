import {
  resolveProjectRef,
  type ResolvedProjectRef,
} from "@scarn/sdk/defaults";
import { readProjectConfig } from "@scarn/worker";
import { connectApi } from "./cli-api-client";

/**
 * Every command that takes a project — `work`, `pipelines push`/`design`
 * — accepts it as `owner/slug` (positional, or `"project"` in
 * `.scarn/scarn.jsonc`) and resolves it to the project id here, once, before
 * doing anything else. Failures throw a `ProjectRefError` that names the ref
 * and the denied action (see `resolveProjectRef` in `@scarn/sdk/defaults`).
 */

/** Completes "You don't have permission to …" for each command. */
export const PROJECT_ACTIONS = {
  work: "run work for",
  push: "push pipelines to",
  design: "design pipelines for",
  validate: "validate pipelines for",
  build: "build pipelines for",
  publish: "publish pipelines to",
  activate: "activate pipelines in",
  run: "run pipelines in",
  automations: "manage automations in",
  inspect: "inspect work items in",
  mcp: "list MCP connection tools in",
  connections: "manage MCP connections in",
  store: "use the store of",
  files: "use the files of",
} as const;

export type ProjectAction =
  (typeof PROJECT_ACTIONS)[keyof typeof PROJECT_ACTIONS];

export const NO_PROJECT_MESSAGE =
  'No project provided. Pass one as `owner/slug` or run `scarn init` to write "project" to .scarn/scarn.jsonc.';

/** The positional ref when given, else `"project"` from `.scarn/scarn.jsonc`. */
export async function pickProjectRef(
  argument: string | undefined,
  rootDir?: string,
): Promise<string | undefined> {
  const fromArgument = argument?.trim() ?? "";
  if (fromArgument.length > 0) {
    return fromArgument;
  }
  return (await readProjectConfig(rootDir))?.project;
}

/** Resolve `ref` against `baseUrl` with the signed-in session. */
export async function resolveCliProjectRef(input: {
  baseUrl: string;
  ref: string;
  action: ProjectAction;
}): Promise<ResolvedProjectRef> {
  const { client } = await connectApi(input.baseUrl);
  return resolveProjectRef(client, input.ref, {
    action: input.action,
  });
}
