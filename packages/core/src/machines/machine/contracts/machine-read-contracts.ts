import { z } from "zod";
import type { Machine, MachineProviders } from "../domain/machine";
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

export const providersToContract = (
  providers: MachineProviders,
): z.infer<typeof machineProvidersSchema> => ({
  ids: [...providers.ids],
  defaultModel: providers.defaultModel,
});

export const machineToContract = (machine: Machine): MyMachineContract => ({
  machineId: machine.machineId,
  name: machine.name,
  cliVersion: machine.cliVersion,
  providers: providersToContract(machine.providers),
  createdAt: machine.createdAt.toISOString(),
  updatedAt: machine.updatedAt.toISOString(),
});
