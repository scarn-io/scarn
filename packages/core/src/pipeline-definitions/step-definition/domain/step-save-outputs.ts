import { assertSaveOutputsGranted } from "@scarn/core/files/project-file/domain/save-outputs";
import {
  saveOutputsRulesSchema,
  type SaveOutputsRule,
} from "@scarn/core/files/project-file/contracts/save-outputs-rules";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { filesGrantsOf } from "@scarn/core/tasks/task/domain/grants";
import { type Grant } from "@scarn/core/tasks/task/contracts/grants";

/**
 * The step's `saveOutputs` rules, parsed, each with a files write grant
 * covering its `to`.
 */
export const validatedSaveOutputs = (
  rules: readonly SaveOutputsRule[],
  grants: readonly Grant[],
): SaveOutputsRule[] => {
  const parsed = saveOutputsRulesSchema.safeParse(rules);
  if (!parsed.success) {
    throw new CoreValidationError(
      `Step definition saveOutputs are invalid: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`,
      "STEP_DEFINITION_SAVE_OUTPUTS_INVALID",
    );
  }
  assertSaveOutputsGranted(parsed.data, filesGrantsOf(grants));
  return parsed.data;
};
