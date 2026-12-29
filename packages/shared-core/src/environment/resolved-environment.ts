/**
 * The worker payload: a run's environment as the server hands it to the
 * worker, what the worker resolves it to, and the errors it can fail with.
 * Its own schema, so storage and the API can change without changing the
 * worker protocol.
 */
import { z } from "zod";
import { ScarnError } from "@scarn/sdk";
import type { JsonSchemaObject } from "../pipelines/document";
import { storedEnvVarsSchema, type EnvVarSpec } from "./env-vars";
import {
  environmentNameSchema,
  environmentRuntimeReadSchema,
} from "./environment-runtime";
import {
  managedRuntimeIdSchema,
  type ManagedRuntimeId,
} from "./managed-runtimes";

/**
 * A named environment's content as the server hands it to the worker:
 * structural only, so a server that stored a looser value still launches.
 */
const resolvedEnvironmentRuntimeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("devcontainer"),
    config: z.string().optional(),
  }),
  z.object({ kind: z.literal("managed"), id: managedRuntimeIdSchema }),
  z.object({ kind: z.literal("host") }),
  z.object({ kind: z.literal("image"), ref: z.string() }),
]);

const jsonSchemaObjectSchema = z.record(
  z.string(),
  z.json(),
) as unknown as z.ZodType<JsonSchemaObject>;

export const resolvedEnvironmentContentSchema = z.object({
  runtime: resolvedEnvironmentRuntimeSchema.optional(),
  vars: storedEnvVarsSchema.optional(),
  description: z.string().optional(),
  inputsSchemaJson: jsonSchemaObjectSchema.optional(),
});

export type ResolvedEnvironmentContent = z.output<
  typeof resolvedEnvironmentContentSchema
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
      content: resolvedEnvironmentContentSchema,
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

/** A run's environment once the worker has resolved it against the checkout. */
export type ResolvedEnvironment = {
  source: "named" | "inline" | "repo-default";
  name?: string;
  runtime:
    | { kind: "devcontainer"; config: string }
    | { kind: "managed"; id: ManagedRuntimeId }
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
