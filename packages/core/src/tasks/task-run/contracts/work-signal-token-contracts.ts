import { z } from "zod";
import { machineReportInputSchema } from "@scarn/core/machines/machine/contracts/machine-contracts";

/**
 * `machineId` (with `machineName`, `cliVersion`, `providers`) records the
 * worker's machine and becomes the token's `mid`. All optional: older CLIs
 * send only `workerId` or no body.
 */
export const issueWorkSignalTokenInputSchema = machineReportInputSchema.extend({
  /** Becomes the token's `sub`; defaults to the caller's user id. */
  workerId: z.string().trim().min(1).max(200).optional(),
});

export type IssueWorkSignalTokenInput = z.infer<
  typeof issueWorkSignalTokenInputSchema
>;

export const workSignalTokenSchema = z.object({
  /** Base URL of the work-signal service; connect at `${url}/projects/:projectId/connect?token=…`. */
  url: z.string(),
  token: z.string(),
  expiresAt: z.string(),
});

export type WorkSignalTokenContract = z.infer<typeof workSignalTokenSchema>;
