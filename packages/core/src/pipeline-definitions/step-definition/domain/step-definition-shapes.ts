import { CoreValidationError } from "@scarn/core/lib/errors";

import {
  type PackageEntrypoint,
  type StepDefinitionEntrypoint,
  type StepDefinitionToolCall,
} from "../contracts/step-definition-terms";

export const isPackageEntrypoint = (
  entrypoint: StepDefinitionEntrypoint,
): entrypoint is PackageEntrypoint => "kind" in entrypoint;

/** Whether `entrypoint` names something to run; write rules only. */
export const entrypointIsComplete = (
  entrypoint: StepDefinitionEntrypoint,
): boolean =>
  isPackageEntrypoint(entrypoint)
    ? entrypoint.package.trim() !== "" && entrypoint.factory.trim() !== ""
    : entrypoint.sourceFile.trim() !== "";

/**
 * Write rules for a code step's entrypoint: it names something to run, and a
 * package entrypoint's `options.key` is the step's key (the worker checks the
 * factory's step against it).
 */
export const assertCodeEntrypoint = (
  key: string,
  entrypointJson: StepDefinitionEntrypoint | null,
): void => {
  if (!entrypointJson || !entrypointIsComplete(entrypointJson)) {
    throw new CoreValidationError(
      "Step definition of kind 'code' requires entrypointJson: { sourceFile } or a package entrypoint",
      "STEP_DEFINITION_ENTRYPOINT_REQUIRED",
    );
  }
  if (
    isPackageEntrypoint(entrypointJson) &&
    entrypointJson.options["key"] !== key
  ) {
    throw new CoreValidationError(
      `Step definition "${key}" has a package entrypoint whose options.key is not the step's key`,
      "STEP_DEFINITION_ENTRYPOINT_KEY_MISMATCH",
    );
  }
};

/**
 * An `mcp_tool` step calls one tool with no LLM: it needs a tool call naming
 * a server and a tool, and a result schema, and has no prompt or entrypoint.
 * The one-server rule needs the step's MCP servers, which live on its
 * execution config: see `assertToolCallFitsMcpServers`.
 */
export const assertMcpToolStepShape = (props: {
  toolCallJson?: StepDefinitionToolCall | null | undefined;
  prompt?: string | null | undefined;
  resultSchemaJson: unknown;
}) => {
  const toolCall = props.toolCallJson;
  if (!toolCall) {
    throw new CoreValidationError(
      "Step definition of kind 'mcp_tool' requires toolCallJson",
      "STEP_DEFINITION_TOOL_CALL_REQUIRED",
    );
  }
  if (!toolCall.server.trim() || !toolCall.tool.trim()) {
    throw new CoreValidationError(
      "Step definition toolCallJson must name a server and a tool",
      "STEP_DEFINITION_TOOL_CALL_INVALID",
    );
  }
  if (props.prompt?.trim()) {
    throw new CoreValidationError(
      "Step definition of kind 'mcp_tool' must not have a prompt",
      "STEP_DEFINITION_PROMPT_NOT_ALLOWED",
    );
  }
  if (props.resultSchemaJson === null) {
    throw new CoreValidationError(
      "Step definition of kind 'mcp_tool' requires a result schema",
      "STEP_DEFINITION_RESULT_SCHEMA_REQUIRED",
    );
  }
};
