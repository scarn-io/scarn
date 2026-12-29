/**
 * An inline environment (a runtime and vars) as the worker reads it, and the
 * rule both it and core's environment format apply to the pair: a host
 * runtime has no container, so no var may need one set up.
 */
import { z } from "zod";
import { storedEnvVarsSchema, type EnvVarSpec } from "./env-vars";
import {
  environmentRuntimeReadSchema,
  rejectRemovedEnvironmentFields,
} from "./environment-runtime";

type EnvironmentVarsAndRuntime = {
  runtime?: { kind: string } | undefined;
  vars?: readonly Pick<EnvVarSpec, "name" | "applies">[] | undefined;
};

/** A var that needs a container to set up, on an environment whose runtime is host. */
export const findHostSetupVar = ({
  runtime,
  vars,
}: EnvironmentVarsAndRuntime):
  Pick<EnvVarSpec, "name" | "applies"> | undefined =>
  runtime?.kind === "host"
    ? (vars ?? []).find((entry) => entry.applies !== "agent")
    : undefined;

export const hostSetupVarMessage = (
  entry: Pick<EnvVarSpec, "name" | "applies">,
): string =>
  `env var "${entry.name}" applies to '${entry.applies}', but runtime 'host' has no container to set up; use 'agent'`;

const inlineEnvironmentRefReadSchema = z.strictObject(
  {
    kind: z.literal("inline"),
    runtime: environmentRuntimeReadSchema.optional(),
    envJson: storedEnvVarsSchema.nullish(),
  },
  { error: rejectRemovedEnvironmentFields },
);

/**
 * An inline environment as read, or a named environment's content in the
 * same shape. Vars are read structurally, without the write rules; the
 * runtime is checked, since the worker launches it.
 */
export const inlineEnvironmentReadSchema = inlineEnvironmentRefReadSchema
  .superRefine((ref, ctx) => {
    if (ref.runtime?.kind !== "host") return;
    for (const entry of ref.envJson ?? []) {
      if (entry.applies !== "agent") {
        ctx.addIssue({
          code: "custom",
          path: ["envJson", entry.name, "applies"],
          message: `env "${entry.name}": applies "${entry.applies}" needs a container to set up; host has none`,
        });
      }
    }
  })
  .nullable();

export type InlineEnvironmentRead = z.input<typeof inlineEnvironmentReadSchema>;

/**
 * A step's environment as the API serves it: a named environment with its
 * input bindings, an inline one, or null for the repository's default.
 */
export type EnvironmentRefRead =
  | {
      kind: "named";
      name: string;
      inputs?: Record<string, string> | undefined;
    }
  | InlineEnvironmentRead;
