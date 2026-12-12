import { z } from "zod";
import { machineProvidersSchema } from "@scarn/core/machines/machine/contracts/machine-read-contracts";
import { projectCreationOriginSchema } from "./project-contracts";

/**
 * `GET /projects/:projectId/setup-status` (ADR 0028): everything the web's
 * onboarding milestones and machine hints need in one read.
 */
export const projectSetupStatusSchema = z.object({
  project: z.object({
    createdAt: z.iso.datetime().nullable(),
    /**
     * Where the project was created from. Always null for now: the origin is
     * sent with `POST /projects` but only recorded in analytics.
     */
    origin: projectCreationOriginSchema.nullable(),
  }),
  /** Whether any member's machine can pick up work; only `offline` is confirmed. */
  presence: z.enum(["online", "offline", "unknown"]),
  /** The caller's machines linked to this project, oldest first. */
  mine: z.array(
    z.object({
      machineId: z.string(),
      name: z.string(),
      /** True with a live push socket, null when it can't be told, else false. */
      online: z.boolean().nullable(),
      providers: machineProvidersSchema,
    }),
  ),
  /** Other members' machines: a count only, never names. */
  others: z.object({ online: z.number().int().nonnegative() }),
  firstPipelinePublished: z.boolean(),
});

export type ProjectSetupStatusContract = z.infer<
  typeof projectSetupStatusSchema
>;
