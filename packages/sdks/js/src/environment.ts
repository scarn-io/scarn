import { z } from "zod";
import { devcontainerConfigPathSchema } from "./devcontainer-config-path";
import type { JsonSchemaObject } from "./contracts/pipeline-document/json";
import {
  envVarsSchema,
  MAX_ENV_VAR_VALUE_LENGTH,
  storedEnvVarsSchema,
  type EnvVarSpec,
} from "./env-vars";
import {
  ENVIRONMENT_INPUT_NAME_PATTERN,
  environmentInputNames,
  environmentInputsSchemaProblems,
  environmentInputTokens,
} from "./environment-inputs-schema";
import { managedRuntimeIdSchema } from "./managed-runtimes";
import { ociImageRefSchema } from "./oci-image-ref";
import { ScarnError } from "./errors";

export const environmentNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "must match /^[a-z0-9][a-z0-9-]*$/");

/**
 * A runtime as read back or handed over (a stored inline environment, a
 * resolved environment sent to the worker): every kind, `image` included.
 */
export const environmentRuntimeReadSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("devcontainer"),
    config: devcontainerConfigPathSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("managed"),
    id: managedRuntimeIdSchema,
  }),
  z.strictObject({ kind: z.literal("host") }),
  z.strictObject({ kind: z.literal("image"), ref: ociImageRefSchema }),
]);

/** A runtime as written. Same rules as a read. */
export const environmentRuntimeSchema = environmentRuntimeReadSchema;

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

/**
 * The fields an environment defines, shared by an inline environment in a
 * task execution config (v3, plus `kind: "inline"`) and a named
 * environment's content (plus `description`). Strict write rules.
 */
export const environmentFieldsSchema = z.strictObject(
  {
    runtime: environmentRuntimeSchema.optional(),
    vars: envVarsSchema.optional(),
  },
  { error: rejectRemovedEnvironmentFields },
);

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

/** A JSON Schema object, kept as written. */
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
 * A named environment's content as written (`PUT
 * /projects/:projectId/environments/:name`, and what `defineEnvironment`
 * compiles to): the inline environment fields plus `description` and the
 * JSON Schema of its `inputs`, with the checks that need the whole
 * environment (no setup vars on host; inputs are a flat object of strings;
 * every `{{inputs.NAME}}` names a declared input).
 */
export const environmentContentSchema = environmentFieldsSchema
  .extend({
    description: z.string().optional(),
    inputsSchemaJson: jsonSchemaObjectSchema.optional(),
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
  });

export type EnvironmentContentInput = z.input<typeof environmentContentSchema>;
/** A named environment's content after parsing: every var carries `applies`. */
export type EnvironmentContentOutput = z.output<
  typeof environmentContentSchema
>;

function rejectHostSetupVars(
  vars: EnvVarSpec[],
  ctx: z.RefinementCtx,
  path: string[],
): void {
  for (const entry of vars) {
    if (entry.applies !== "agent") {
      ctx.addIssue({
        code: "custom",
        path: [...path, entry.name, "applies"],
        message: `env "${entry.name}": applies "${entry.applies}" needs a container to set up; host has none`,
      });
    }
  }
}

/**
 * A named environment's input bindings, as a step or task execution config
 * stores them: each value a literal or an `{{input.…}}` template over the
 * step's input. Unbound inputs take their defaults from the environment.
 */
export const environmentInputBindingsSchema = z.record(
  z
    .string()
    .regex(
      ENVIRONMENT_INPUT_NAME_PATTERN,
      `must match ${String(ENVIRONMENT_INPUT_NAME_PATTERN)}`,
    ),
  z.string().max(MAX_ENV_VAR_VALUE_LENGTH),
);

const namedEnvironmentRefSchema = z.strictObject({
  kind: z.literal("named"),
  name: environmentNameSchema,
  inputs: environmentInputBindingsSchema.optional(),
});

const namedEnvironmentRefReadSchema = namedEnvironmentRefSchema.extend({
  inputs: z.record(z.string(), z.string()).optional(),
});

const inlineEnvironmentRefSchema = z.strictObject(
  {
    kind: z.literal("inline"),
    runtime: environmentRuntimeSchema.optional(),
    envJson: envVarsSchema.nullish(),
  },
  { error: rejectRemovedEnvironmentFields },
);

function rejectHostSetupRef(
  ref: z.output<
    typeof inlineEnvironmentRefSchema | typeof namedEnvironmentRefSchema
  >,
  ctx: z.RefinementCtx,
): void {
  if (ref.kind === "inline" && ref.runtime?.kind === "host") {
    rejectHostSetupVars(ref.envJson ?? [], ctx, ["envJson"]);
  }
}

/** Inline refs contain compiled vars, so they retain input templates. */
export const environmentRefSchema = z
  .discriminatedUnion("kind", [
    namedEnvironmentRefSchema,
    inlineEnvironmentRefSchema,
  ])
  .superRefine(rejectHostSetupRef)
  .nullable();

/** Resolution accepts persisted/public read refs without reapplying env-var write rules. */
const inlineEnvironmentRefReadSchema = inlineEnvironmentRefSchema.extend({
  runtime: environmentRuntimeReadSchema.optional(),
  envJson: storedEnvVarsSchema.nullish(),
});

export const environmentRefReadSchema = z
  .discriminatedUnion("kind", [
    namedEnvironmentRefReadSchema,
    inlineEnvironmentRefReadSchema,
  ])
  .superRefine(rejectHostSetupRef)
  .nullable();

/** An inline environment as read, or a named environment's content in the same shape. */
export const inlineEnvironmentReadSchema = inlineEnvironmentRefReadSchema
  .superRefine(rejectHostSetupRef)
  .nullable();

/**
 * Read-side counterpart of `environmentFieldsSchema`: structural only, so
 * tightening a write rule never makes a stored row unreadable.
 */
export const storedEnvironmentRuntimeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("devcontainer"),
    config: z.string().optional(),
  }),
  z.object({ kind: z.literal("managed"), id: managedRuntimeIdSchema }),
  z.object({ kind: z.literal("host") }),
  z.object({ kind: z.literal("image"), ref: z.string() }),
]);

export const storedEnvironmentFieldsSchema = z.object({
  runtime: storedEnvironmentRuntimeSchema.optional(),
  vars: storedEnvVarsSchema.optional(),
});

/** Read-side shape of a named environment's content. */
export const storedEnvironmentContentSchema =
  storedEnvironmentFieldsSchema.extend({
    description: z.string().optional(),
    inputsSchemaJson: jsonSchemaObjectSchema.optional(),
  });

export type StoredEnvironmentContent = z.output<
  typeof storedEnvironmentContentSchema
>;

/**
 * A run's environment as the server hands it to the worker: an inline
 * environment as stored, a named environment's pinned version with its
 * content, a name the project no longer has (`notFound`), or null for the
 * repository's default.
 */
export const resolvedEnvironmentRefSchema = z
  .union([
    // Not strict: a server older than the removal of environment connectors
    // still sends `connectors`, which is dropped.
    z.object({
      kind: z.literal("inline"),
      runtime: environmentRuntimeReadSchema.optional(),
      envJson: storedEnvVarsSchema.nullish(),
    }),
    z.strictObject({
      kind: z.literal("named"),
      name: environmentNameSchema,
      version: z.number().int().positive(),
      content: storedEnvironmentContentSchema,
      /** The step's input bindings: literals and `{{input.…}}` templates. */
      inputs: z.record(z.string(), z.string()).optional(),
    }),
    z.strictObject({
      kind: z.literal("named"),
      name: environmentNameSchema,
      notFound: z.literal(true),
    }),
  ])
  .nullable();

export type ResolvedEnvironmentRef = z.output<
  typeof resolvedEnvironmentRefSchema
>;

export type ResolvedEnvironmentRefInput = z.input<
  typeof resolvedEnvironmentRefSchema
>;

export type EnvironmentRefRead = z.input<typeof environmentRefReadSchema>;
export type EnvironmentRef = z.input<typeof environmentRefSchema>;
export type ResolvedEnvironment = {
  source: "named" | "inline" | "repo-default";
  name?: string;
  runtime:
    | { kind: "devcontainer"; config: string }
    | { kind: "managed"; id: z.infer<typeof managedRuntimeIdSchema> }
    | { kind: "host" }
    | { kind: "image"; ref: string };
  envVars: EnvVarSpec[];
};

export class EnvironmentNotFoundError extends ScarnError {
  readonly kind = "EnvironmentNotFound";
  declare readonly code: "SCARN_ENVIRONMENT_NOT_FOUND";

  constructor(readonly environmentName: string) {
    super(
      "SCARN_ENVIRONMENT_NOT_FOUND",
      `Environment not found: ${environmentName}`,
    );
    this.name = "EnvironmentNotFoundError";
  }
}

export class EnvironmentInvalidError extends ScarnError {
  readonly kind = "EnvironmentInvalid";
  declare readonly code: "SCARN_ENVIRONMENT_INVALID";

  /** `environment` is `environment <name> v<N>` for a named environment. */
  constructor(
    readonly environment: string | undefined,
    readonly issues: z.ZodError["issues"],
  ) {
    super(
      "SCARN_ENVIRONMENT_INVALID",
      `Invalid ${environment ?? "environment reference"}: ${issues
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; ")}`,
    );
    this.name = "EnvironmentInvalidError";
  }
}

export class BrokenDevcontainerReferenceError extends ScarnError {
  readonly kind = "BrokenDevcontainerReference";
  declare readonly code: "SCARN_DEVCONTAINER_REFERENCE_BROKEN";

  constructor(
    readonly configPath: string,
    discoveryPaths?: readonly string[],
  ) {
    super(
      "SCARN_DEVCONTAINER_REFERENCE_BROKEN",
      discoveryPaths
        ? `Devcontainer auto-discovery found no config; checked: ${discoveryPaths.join(", ")}`
        : `Devcontainer config not found: ${configPath}`,
    );
    this.name = "BrokenDevcontainerReferenceError";
  }
}

export type EnvironmentError =
  | EnvironmentNotFoundError
  | EnvironmentInvalidError
  | BrokenDevcontainerReferenceError;
