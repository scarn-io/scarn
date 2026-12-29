import { z } from "zod";

/**
 * The format of a step's or environment's declared environment variables
 * (`envJson`, `vars`).
 *
 * A variable is declared one of three ways, discriminated on `source`:
 *
 * - `value`: a literal or `{{input.…}}` template, stored in the definition
 *   and rendered per run. `secret` only controls log masking.
 * - `inherit`: read from the **worker** host at run time (`.scarn/.env`,
 *   then `process.env`). Only the variable *name* is stored. `mcp`, when set,
 *   is the step's `opencodeMcpJson` key of the ref'd MCP server the variable
 *   belongs to; absent means a plain step variable.
 * - `secret`: a project secret saved in Scarn, looked up by `secretName` at
 *   run time (`.scarn/.env` on the worker, then Scarn; never `process.env`).
 *   Only the secret's name is stored. Always masked; never has a default.
 *
 * `applies` says which process a variable reaches (default `agent`):
 *
 * - `agent`: the agent (or code step) process, as `docker exec -e` argv on a
 *   container run, hence the entry count and value length caps.
 * - `setup`: only the `devcontainer up` process, so `initializeCommand` sees
 *   it. It overrides the worker's own variable of the same name. Scarn never
 *   adds it to `containerEnv`; the repo forwards it with
 *   `${localEnv:NAME:default}` if it wants it inside the container.
 * - `both`: both of the above.
 *
 * `setup` and `both` need a container to set up, so they are rejected on a
 * host (`no_workspace`) step, and on an MCP variable, since MCP servers run
 * inside the agent.
 *
 * The SDK keeps an authoring copy of the name rules and the input-token check
 * (`packages/sdks/js/src/env-vars.ts`); `tests/environment/sdk-copies.test.ts`
 * runs both on the same cases.
 */

export const ENV_VAR_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

/** Names Scarn manages itself; a step may not declare them. */
export const RESERVED_ENV_VAR_NAMES: readonly string[] = [
  "HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "OPENCODE_CONFIG_CONTENT",
  "npm_config_cache",
];

export const RESERVED_ENV_VAR_PREFIX = "SCARN_";

export const MAX_ENV_VARS = 64;
export const MAX_ENV_VAR_NAME_LENGTH = 128;
export const MAX_ENV_VAR_VALUE_LENGTH = 4096;

const INPUT_TOKEN_PATTERN = /\{\{input\.[^}]+\}\}/;

/** True when `value` interpolates at least one `{{input.…}}` token. */
export function containsInputToken(value: string): boolean {
  return INPUT_TOKEN_PATTERN.test(value);
}

export function isReservedEnvVarName(name: string): boolean {
  return (
    name.startsWith(RESERVED_ENV_VAR_PREFIX) ||
    RESERVED_ENV_VAR_NAMES.includes(name)
  );
}

const envVarNameSchema = z
  .string()
  .max(MAX_ENV_VAR_NAME_LENGTH)
  .regex(ENV_VAR_NAME_PATTERN, "must match /^[A-Z_][A-Z0-9_]*$/")
  .refine((name) => !isReservedEnvVarName(name), {
    message: `is reserved (SCARN_*, ${RESERVED_ENV_VAR_NAMES.join(", ")})`,
  })
  .describe(
    `The variable's name: \`[A-Z_][A-Z0-9_]*\`, not \`SCARN_*\` or ${RESERVED_ENV_VAR_NAMES.join(", ")}.`,
  );

const envVarValueSchema = z.string().max(MAX_ENV_VAR_VALUE_LENGTH);

export const envVarAppliesValues = ["agent", "setup", "both"] as const;
export type EnvVarApplies = (typeof envVarAppliesValues)[number];

const envVarAppliesSchema = z
  .enum(envVarAppliesValues)
  .default("agent")
  .describe(
    "Which process the variable reaches: `agent` (the agent or code step), `setup` (only `devcontainer up`) or `both`. `setup` and `both` need a container.",
  );

/** True when the variable reaches the agent (or code step) process. */
export function appliesToAgent(applies: EnvVarApplies): boolean {
  return applies !== "setup";
}

/** True when the variable reaches the `devcontainer up` process. */
export function appliesToSetup(applies: EnvVarApplies): boolean {
  return applies === "setup" || applies === "both";
}

/**
 * True when `name` is a worker-side variable an `inherit` entry may not read:
 * `SCARN_*` carries the worker's own credentials and configuration, which
 * must never be copied into a step's agent container.
 */
export function isUninheritableWorkerEnvVarName(name: string): boolean {
  return name.toUpperCase().startsWith(RESERVED_ENV_VAR_PREFIX);
}

export const valueEnvVarSchema = z
  .object({
    name: envVarNameSchema,
    source: z.literal("value"),
    value: envVarValueSchema.describe(
      "A literal, or a template with `{{input.…}}` tokens rendered per run.",
    ),
    secret: z
      .boolean()
      .describe(
        "Masks the value in logs. A secret value must contain an `{{input.…}}` token.",
      ),
    applies: envVarAppliesSchema,
  })
  .strict()
  .refine((entry) => !entry.secret || containsInputToken(entry.value), {
    path: ["value"],
    message:
      "a secret value must contain an {{input.…}} token; a static secret would be stored in plaintext. Use Env.inherit({ secret: true }) instead",
  })
  .meta({
    id: "ValueEnvVar",
    description:
      "A variable whose value is stored in the definition: a literal or an `{{input.…}}` template.",
  });

export const inheritEnvVarSchema = z
  .object({
    name: envVarNameSchema,
    source: z.literal("inherit"),
    from: z
      .string()
      .max(MAX_ENV_VAR_NAME_LENGTH)
      .regex(
        /^[A-Za-z_][A-Za-z0-9_]*$/,
        "must be a valid environment variable name",
      )
      .refine((from) => !isUninheritableWorkerEnvVarName(from), {
        message: `cannot read worker variables starting with ${RESERVED_ENV_VAR_PREFIX}`,
      })
      .describe(
        "The worker variable to read (`.scarn/.env`, then `process.env`). Not `SCARN_*`.",
      ),
    secret: z.boolean().describe("Masks the value in logs."),
    optional: z
      .boolean()
      .describe("When true, a missing worker variable is left unset."),
    default: envVarValueSchema
      .optional()
      .describe(
        "Used when the worker variable is missing. Not allowed on a secret.",
      ),
    mcp: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The step's `opencodeMcpJson` key of the MCP server this variable belongs to.",
      ),
    applies: envVarAppliesSchema,
  })
  .strict()
  .refine((entry) => !(entry.secret && entry.default !== undefined), {
    path: ["default"],
    message: "a secret cannot carry a default; it would be stored in plaintext",
  })
  .meta({
    id: "InheritEnvVar",
    description:
      "A variable read from the worker host at run time; only its name is stored.",
  });

export const secretEnvVarSchema = z
  .object({
    name: envVarNameSchema,
    source: z.literal("secret"),
    secretName: envVarNameSchema.describe(
      "The project secret to look up at run time.",
    ),
    applies: envVarAppliesSchema,
  })
  .strict()
  .meta({
    id: "SecretEnvVar",
    description:
      "A project secret saved in Scarn, looked up by name at run time. Always masked.",
  });

export const envVarSpecSchema = z
  .discriminatedUnion("source", [
    valueEnvVarSchema,
    inheritEnvVarSchema,
    secretEnvVarSchema,
  ])
  .meta({
    id: "EnvVar",
    description:
      "One declared environment variable: a stored `value`, an `inherit`ed worker variable or a project `secret`.",
  });

/** True when the variable's value must be masked in logs. */
export function isMaskedEnvVar(entry: EnvVarSpec): boolean {
  return entry.source === "secret" || entry.secret;
}

/**
 * The full value of a step's `envJson` or an environment's `vars`: a bounded
 * list of uniquely named entries.
 */
export const envVarsSchema = z
  .array(envVarSpecSchema)
  .max(MAX_ENV_VARS)
  .refine(
    (entries) =>
      new Set(entries.map((entry) => entry.name)).size === entries.length,
    { message: "environment variable names must be unique" },
  )
  .describe(
    `At most ${String(MAX_ENV_VARS)} environment variables with unique names.`,
  );

/**
 * Read-side schema for `envJson` as persisted and served. Structural only:
 * unknown keys are stripped and the write-time refinements (reserved names,
 * caps, secret rules) are not re-applied, so tightening those rules can never
 * make an already-stored row unreadable. Only a change to the stored shape
 * itself can break it, and `tests/environment/env-vars-stored-compat.test.ts`
 * pins that. `applies` reads as `agent` when absent, the behavior before it
 * existed.
 */
export const storedEnvVarsSchema = z.array(
  z.discriminatedUnion("source", [
    z.object({
      name: z.string(),
      source: z.literal("value"),
      value: z.string(),
      secret: z.boolean(),
      applies: z.enum(envVarAppliesValues).default("agent"),
    }),
    z.object({
      name: z.string(),
      source: z.literal("inherit"),
      from: z.string(),
      secret: z.boolean(),
      optional: z.boolean(),
      default: z.string().optional(),
      mcp: z.string().optional(),
      applies: z.enum(envVarAppliesValues).default("agent"),
    }),
    z.object({
      name: z.string(),
      source: z.literal("secret"),
      secretName: z.string(),
      applies: z.enum(envVarAppliesValues).default("agent"),
    }),
  ]),
);

export type EnvVarSpec = z.output<typeof envVarSpecSchema>;
export type EnvVarSpecInput = z.input<typeof envVarSpecSchema>;
export type EnvVarsInput = z.input<typeof envVarsSchema>;
