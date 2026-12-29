/**
 * The parts of the environment format the worker checks too: an
 * environment's name and its runtime. Core's environment format
 * (`pipeline-definitions/environment/contracts/environment-format.ts`)
 * composes them into the content the server accepts.
 */
import { z } from "zod";
import { devcontainerConfigPathSchema } from "./devcontainer-config-path";
import { managedRuntimeIdSchema } from "./managed-runtimes";
import { ociImageRefSchema } from "./oci-image-ref";

export const ENVIRONMENT_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export const environmentNameSchema = z
  .string()
  .regex(ENVIRONMENT_NAME_PATTERN, "must match /^[a-z0-9][a-z0-9-]*$/")
  .describe(
    "A named environment's name, `[a-z0-9][a-z0-9-]*`, unique in its project.",
  );

/**
 * Where a step runs: the repository's devcontainer, a worker-supplied managed
 * runtime, the worker host, or a prebuilt OCI image.
 */
export const environmentRuntimeSchema = z
  .discriminatedUnion("kind", [
    z
      .strictObject({
        kind: z.literal("devcontainer"),
        config: devcontainerConfigPathSchema
          .optional()
          .describe(
            "Repo-relative path to the devcontainer config. Without it the worker looks for `.devcontainer/devcontainer.json`, then `devcontainer.json`.",
          ),
      })
      .describe("The repository's devcontainer."),
    z
      .strictObject({
        kind: z.literal("managed"),
        id: managedRuntimeIdSchema,
      })
      .describe(
        "A worker-supplied container; the worker owns its image and config.",
      ),
    z
      .strictObject({ kind: z.literal("host") })
      .describe("The worker host, without a container."),
    z
      .strictObject({ kind: z.literal("image"), ref: ociImageRefSchema })
      .describe("A container started from a prebuilt OCI image."),
  ])
  .meta({
    id: "EnvironmentRuntime",
    description:
      "Where a step runs: `devcontainer`, `managed`, `host` or `image`.",
  });

/**
 * A runtime as read back or handed over (a stored inline environment, a
 * resolved environment sent to the worker). Same rules as a write.
 */
export const environmentRuntimeReadSchema = environmentRuntimeSchema;

export type EnvironmentRuntime = z.output<typeof environmentRuntimeSchema>;

/** Why an environment written with `connectors` is rejected, and what replaces it. */
export const ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE =
  'environments have no connectors any more: mount the connector in the step\'s `connectors` (`import { datadog } from "@scarn/sdk/connectors"`) or connect it to the project';

/**
 * Explains fields environments no longer have: no branch (the step's repo
 * `baseBranch` picks the code) and no connectors (a step mounts a
 * connector from `@scarn/sdk/connectors` in its `connectors`).
 */
export const rejectRemovedEnvironmentFields: z.core.$ZodErrorMap = (issue) => {
  if (issue.code !== "unrecognized_keys") return undefined;
  if (issue.keys.includes("connectors")) {
    return ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE;
  }
  if (issue.keys.includes("branch")) {
    return "environments have no branch; use the step's repo baseBranch";
  }
  return undefined;
};
