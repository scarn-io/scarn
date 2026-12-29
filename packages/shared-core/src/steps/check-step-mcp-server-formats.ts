/**
 * The MCP server format checks for steps collected offline (the local
 * studio), where no server checks them: each `opencodeMcpJson` entry's
 * shape, and that its `environment` and `headers` values are placeholders.
 * Each problem names the step and the server, as `validateDefinitionSpecs`
 * reports its own checks.
 */
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import type { DefinitionValidationIssue } from "@scarn/sdk/validation";
import { plaintextMcpValueIssues } from "./mcp-env-placeholders";
import {
  openCodeMcpServerConfigSchema,
  type OpenCodeMcpServers,
} from "./opencode-mcp";

const pathSuffix = (path: readonly PropertyKey[]): string =>
  path.length > 0 ? ` ${path.map(String).join(".")}` : "";

function serverIssues(
  stepKey: string,
  key: string,
  server: OpenCodeMcpServers[string],
): DefinitionValidationIssue[] {
  const issue = (
    path: readonly PropertyKey[],
    message: string,
  ): DefinitionValidationIssue => ({
    check: "mcp-server",
    severity: "error",
    message: `Step "${stepKey}" MCP server "${key}"${pathSuffix(path)}: ${message}`,
  });
  const result = openCodeMcpServerConfigSchema.safeParse(server);
  if (!result.success) {
    return result.error.issues.map(({ path, message }) => issue(path, message));
  }
  return plaintextMcpValueIssues(result.data).map(({ path, message }) =>
    issue(path, message),
  );
}

function stepIssues(step: StepDefinitionSpec): DefinitionValidationIssue[] {
  return Object.entries(step.opencodeMcpJson ?? {}).flatMap(([key, server]) =>
    serverIssues(step.key, key, server),
  );
}

/** Every MCP server format problem in `steps`, step by step. */
export function checkStepMcpServerFormats(
  steps: readonly StepDefinitionSpec[],
): DefinitionValidationIssue[] {
  return steps.flatMap(stepIssues);
}
