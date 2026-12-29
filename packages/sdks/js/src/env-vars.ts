import { z } from "zod";

/**
 * The SDK's authoring copy of the environment variable rules. The format
 * itself lives in `@scarn/shared-core/environment` (`env-vars.ts`) and the
 * server checks it at push; the SDK keeps the name rules and the
 * `{{input.…}}` check its authoring helpers need, and the per-source entry
 * schemas.
 * `packages/shared-core/tests/environment/sdk-copies.test.ts` runs both
 * copies on the same cases.
 *
 * A step declares each variable one of three ways, discriminated on `source`:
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
  });

const envVarValueSchema = z.string().max(MAX_ENV_VAR_VALUE_LENGTH);

export const envVarAppliesValues = ["agent", "setup", "both"] as const;
export type EnvVarApplies = (typeof envVarAppliesValues)[number];

const envVarAppliesSchema = z.enum(envVarAppliesValues).default("agent");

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
    value: envVarValueSchema,
    secret: z.boolean(),
    applies: envVarAppliesSchema,
  })
  .strict()
  .refine((entry) => !entry.secret || containsInputToken(entry.value), {
    path: ["value"],
    message:
      "a secret value must contain an {{input.…}} token; a static secret would be stored in plaintext. Use Env.inherit({ secret: true }) instead",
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
      }),
    secret: z.boolean(),
    optional: z.boolean(),
    default: envVarValueSchema.optional(),
    mcp: z.string().min(1).optional(),
    applies: envVarAppliesSchema,
  })
  .strict()
  .refine((entry) => !(entry.secret && entry.default !== undefined), {
    path: ["default"],
    message: "a secret cannot carry a default; it would be stored in plaintext",
  });

export const secretEnvVarSchema = z
  .object({
    name: envVarNameSchema,
    source: z.literal("secret"),
    secretName: envVarNameSchema,
    applies: envVarAppliesSchema,
  })
  .strict();

export type EnvVarSpecInput = z.input<
  | typeof valueEnvVarSchema
  | typeof inheritEnvVarSchema
  | typeof secretEnvVarSchema
>;
export type EnvVarsInput = EnvVarSpecInput[];
