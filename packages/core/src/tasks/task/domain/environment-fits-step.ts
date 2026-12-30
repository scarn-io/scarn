import {
  describeBaseBranchEnvProblem,
  findBaseBranchEnvProblems,
  repoCheckoutTemplate,
} from "@scarn/shared-core/steps";
import type { StoredEnvironmentContent } from "@scarn/core/pipeline-definitions/environment/contracts/environment-content-stored";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  checkEnvironmentInputBindings,
  environmentInputBindingsError,
} from "@scarn/core/pipeline-definitions/environment/domain/check-environment-input-bindings";
import type { TaskKind } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import type { TaskExecutionConfigContent } from "@scarn/core/tasks/task-execution-config/contracts/task-execution-config-stored";

export const ENVIRONMENT_OVERRIDE_INCOMPATIBLE =
  "ENVIRONMENT_OVERRIDE_INCOMPATIBLE";

const incompatible = (name: string, reason: string, detail: string) =>
  new CoreValidationError(
    `Environment "${name}" doesn't fit this step: ${detail}`,
    ENVIRONMENT_OVERRIDE_INCOMPATIBLE,
    { name, reason },
  );

/**
 * Decision 4: whether the named environment `name` (one version's
 * `content`) can replace a step's environment. A `code` step can't run on a
 * `host` or `image` runtime, and every `{{env.X}}` in the step's `repo.baseBranch`
 * or `repo.sha` must be a non-secret var of the environment. Returns the first problem as a
 * 422 `ENVIRONMENT_OVERRIDE_INCOMPATIBLE`. Then `bindings` must fit the
 * environment's inputs (`checkEnvironmentInputBindings`; 422
 * `ENVIRONMENT_INPUT_*`); with `stepInputSchemaJson`, every `{{input.X}}`
 * in a binding must name a field of it. `null` when it fits. Checked when
 * the Task is created and again at startup against the pinned version.
 */
export const environmentFitsStep = ({
  name,
  content,
  stepKind,
  stepConfig,
  bindings,
  stepInputSchemaJson,
}: {
  name: string;
  content: StoredEnvironmentContent;
  stepKind: TaskKind;
  stepConfig: Pick<TaskExecutionConfigContent, "git" | "mcp"> | null;
  bindings?: Readonly<Record<string, string>>;
  stepInputSchemaJson?: AnyJsonObject;
}): CoreValidationError | null => {
  if (stepKind === "code" && content.runtime?.kind === "host") {
    return incompatible(
      name,
      "code_step_host_runtime",
      "a code step can't run on a host runtime",
    );
  }
  if (stepKind === "code" && content.runtime?.kind === "image") {
    return incompatible(
      name,
      "code_step_image_runtime",
      "a code step can't run on an image runtime",
    );
  }
  const checkout = repoCheckoutTemplate(stepConfig?.git);
  if (checkout !== null) {
    const [problem] = findBaseBranchEnvProblems(
      checkout.template,
      content.vars ?? [],
    );
    if (problem !== undefined) {
      return incompatible(
        name,
        checkout.field === "sha" ? "commit_sha_env" : "base_branch_env",
        `repo.${checkout.field}: ${describeBaseBranchEnvProblem(problem, checkout.field)}`,
      );
    }
  }
  return environmentInputBindingsError(
    name,
    checkEnvironmentInputBindings(
      content.inputsSchemaJson,
      bindings,
      stepInputSchemaJson,
    ),
  );
};
