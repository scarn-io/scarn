/**
 * The environment definition format: what `PUT
 * /projects/:projectId/environments/:name` accepts as `content`, what a step
 * or task execution config writes as an inline environment, and the input
 * bindings a named reference carries. The PUT route embeds the content
 * schema as `EnvironmentContent`, which is how the SDK gets its type. The
 * parts the worker checks too (names, runtimes, env vars) come from
 * `@scarn/shared-core/environment`.
 */
import {
  envVarsSchema,
  environmentRuntimeSchema,
  findHostSetupVar,
  hostSetupVarMessage,
  rejectRemovedEnvironmentFields,
} from "@scarn/shared-core/environment";
import type { JsonSchemaObject } from "@scarn/shared-core/pipelines";
import { z } from "zod";
import {
  environmentInputNames,
  environmentInputsSchemaProblems,
  environmentInputTokens,
} from "./environment-inputs-schema";

export {
  ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE,
  environmentInputBindingsSchema,
  environmentNameSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  findHostSetupVar,
  hostSetupVarMessage,
  rejectRemovedEnvironmentFields,
} from "@scarn/shared-core/environment";

/**
 * The fields an environment defines, shared by an inline environment in a
 * task execution config (v3, plus `kind: "inline"`) and a named
 * environment's content (plus `description`). Strict write rules.
 */
export const environmentFieldsSchema = z.strictObject(
  {
    runtime: environmentRuntimeSchema
      .optional()
      .describe("Where steps run. Defaults to the repository's runtime."),
    vars: envVarsSchema
      .optional()
      .describe("The environment variables steps get."),
  },
  { error: rejectRemovedEnvironmentFields },
);

const jsonSchemaObjectSchema = z.record(
  z.string(),
  z.json(),
) as unknown as z.ZodType<JsonSchemaObject>;

type EnvironmentVarTemplates = {
  vars?:
    | readonly (
        | { name: string; source: "value"; value: string }
        | { name: string; source: "inherit"; default?: string | undefined }
        | { name: string; source: "secret" }
      )[]
    | undefined;
};

/**
 * Every `{{inputs.NAME}}` token in an environment's vars that names no
 * declared input, with the var it appears in.
 */
export function findUndeclaredEnvironmentInputTokens(
  { vars }: EnvironmentVarTemplates,
  inputNames: readonly string[],
): { varName: string; input: string }[] {
  return (vars ?? []).flatMap((entry) => {
    const template =
      entry.source === "value"
        ? entry.value
        : entry.source === "inherit"
          ? entry.default
          : undefined;
    if (template === undefined) return [];
    return environmentInputTokens(template)
      .filter((input) => !inputNames.includes(input))
      .map((input) => ({ varName: entry.name, input }));
  });
}

/**
 * A named environment's content as written, with the checks that need the
 * whole environment: no setup vars on host; inputs are a flat object of
 * strings; every `{{inputs.NAME}}` names a declared input.
 */
export const environmentContentSchema = environmentFieldsSchema
  .extend({
    description: z
      .string()
      .optional()
      .describe("What the environment is for, shown in the UI."),
    inputsSchemaJson: jsonSchemaObjectSchema
      .optional()
      .describe(
        "The JSON Schema of the environment's inputs: a flat object of string properties. A step binds them; vars read them as `{{inputs.NAME}}`.",
      ),
  })
  .superRefine((value, context) => {
    const setupVar = findHostSetupVar(value);
    if (setupVar !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["vars"],
        message: hostSetupVarMessage(setupVar),
      });
    }
    if (value.inputsSchemaJson !== undefined) {
      for (const problem of environmentInputsSchemaProblems(
        value.inputsSchemaJson,
      )) {
        context.addIssue({
          code: "custom",
          path: ["inputsSchemaJson", ...problem.path],
          message: problem.message,
        });
      }
    }
    const inputNames = environmentInputNames(value.inputsSchemaJson);
    for (const { varName, input } of findUndeclaredEnvironmentInputTokens(
      value,
      inputNames,
    )) {
      context.addIssue({
        code: "custom",
        path: ["vars"],
        message: `env "${varName}": {{inputs.${input}}} names no input; declared inputs: ${inputNames.length > 0 ? inputNames.join(", ") : "none"}`,
      });
    }
  })
  .meta({
    id: "EnvironmentContent",
    description:
      "A named environment's content: where its steps run, the variables they get, and the inputs a step binds.",
  });

export type EnvironmentContentInput = z.input<typeof environmentContentSchema>;
/** A named environment's content after parsing: every var carries `applies`. */
export type EnvironmentContentOutput = z.output<
  typeof environmentContentSchema
>;
