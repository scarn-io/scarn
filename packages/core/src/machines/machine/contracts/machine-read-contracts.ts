import { z } from "zod";
import { machineIdSchema } from "./machine-contracts";

export const machineProvidersSchema = z.object({
  ids: z.array(z.string()),
  defaultModel: z.string().nullable(),
});

/** One of the caller's machines, as `GET /me/machines` lists it. */
export const myMachineSchema = z.object({
  machineId: z.string(),
  name: z.string(),
  cliVersion: z.string().nullable(),
  providers: machineProvidersSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type MyMachineContract = z.infer<typeof myMachineSchema>;

export const machineParamsSchema = z.object({ machineId: machineIdSchema });

export const removeMachineResponseSchema = z.object({
  deleted: z.literal(true),
});
