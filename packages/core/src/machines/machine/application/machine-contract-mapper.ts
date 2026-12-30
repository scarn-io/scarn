import type { z } from "zod";
import type {
  MyMachineContract,
  machineProvidersSchema,
} from "../contracts/machine-read-contracts";
import type { Machine, MachineProviders } from "../domain/machine";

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
