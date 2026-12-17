import { z } from "zod";

/**
 * A machine id as the CLI generates it: a random id it keeps in
 * `~/.scarn/config.jsonc`. Matches the work-signal token's `mid` claim
 * (1–128 characters), restricted to URL-safe characters.
 */
export const machineIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/, "Invalid machine id");

export const MAX_MACHINE_PROVIDERS = 16;

/** An AI provider id the worker found credentials for, such as `anthropic`. */
export const machineProviderIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, "Invalid provider id");

/**
 * The AI providers a machine can use: provider names and the default model,
 * never credentials. Write schema; stored rows are read by
 * `readStoredMachineProviders`.
 */
export const machineProvidersInputSchema = z.strictObject({
  ids: z
    .array(machineProviderIdSchema)
    .max(MAX_MACHINE_PROVIDERS)
    .transform((ids) => [...new Set(ids)]),
  /** `AGENT_DEFAULT_MODEL` when set, such as `anthropic/claude-sonnet-4-5`. */
  defaultModel: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._:/@-]+$/, "Invalid model id")
    .nullable()
    .default(null),
});

export type MachineProvidersInput = z.infer<typeof machineProvidersInputSchema>;

export const MAX_MACHINE_CONNECTOR_OVERRIDES = 64;

const envNameSchema = z
  .string()
  .max(128)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Invalid variable name");

/**
 * The machine overrides the machine's `.scarn/.env` for the project serves
 * (ADR 0035 decision 11): connector, method and variable names, never
 * values. Write schema; stored rows are read by
 * `readStoredMachineConnectorOverrides`.
 */
export const machineConnectorOverridesInputSchema = z
  .array(
    z.strictObject({
      connectorId: z
        .string()
        .max(64)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid connector id"),
      methodId: z
        .string()
        .max(64)
        .regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "Invalid method id"),
      envNames: z.array(envNameSchema).max(16),
    }),
  )
  .max(MAX_MACHINE_CONNECTOR_OVERRIDES);

/**
 * What a worker reports about its machine when it asks for a work-signal
 * token. Every field is optional so older CLIs keep working; nothing is
 * recorded without `machineId`.
 */
export const machineReportInputSchema = z.object({
  machineId: machineIdSchema.optional(),
  /** The machine's display name; the hostname by default. */
  machineName: z.string().trim().min(1).max(200).optional(),
  cliVersion: z.string().trim().min(1).max(64).optional(),
  providers: machineProvidersInputSchema.optional(),
  /** This project's machine overrides; omitted by older CLIs, which keeps the stored ones. */
  connectorOverrides: machineConnectorOverridesInputSchema.optional(),
});

export type MachineReportInput = z.infer<typeof machineReportInputSchema>;
