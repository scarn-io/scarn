/** Public types for the pipeline validator. */

export type ValidationErrorCode =
  | "schema"
  | "not_in_v1"
  | "unknown_node"
  | "unreachable_node"
  | "unknown_step"
  | "unknown_pipeline"
  | "unknown_automation"
  | "route_without_when"
  | "missing_arg"
  | "extra_arg"
  | "missing_output"
  | "type_mismatch"
  | "invalid_reference"
  | "unknown_path"
  | "reference_not_allowed"
  | "reach_back"
  | "operator_type"
  | "invalid_condition"
  | "split"
  | "unknown_error_name"
  | "conversation_needs_turns";

export interface ValidationError {
  code: ValidationErrorCode;
  /** RFC 6901 JSON pointer into the document, e.g. `/nodes/fix/next/routes/1/args/plan`. */
  path: string;
  message: string;
  hint?: string;
}

export type ValidationWarningCode =
  "PIPELINE_CONVERSATION_KEY_PARALLEL" | "PIPELINE_UNGATED_SIDE_EFFECT";

/** Something valid that probably doesn't do what the author meant. It never blocks publishing. */
export interface ValidationWarning {
  code: ValidationWarningCode;
  /** RFC 6901 JSON pointer into the document. */
  path: string;
  message: string;
  hint?: string;
}

/** `"<path>: <message> <hint>"`, the one-line form the CLI prints. */
export function formatValidationError(
  error: Pick<ValidationError, "path" | "message" | "hint">,
): string {
  const location = error.path === "" ? "/" : error.path;
  return error.hint === undefined
    ? `${location}: ${error.message}`
    : `${location}: ${error.message}. ${error.hint}`;
}
