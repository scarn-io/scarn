import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";

/**
 * One project secret's value given to the worker holding a task run's claim.
 * `secretName` is the name at delivery time; `userId` and `machineId` are the
 * claim's user and machine (`machineId` null when the worker sent none).
 */
export type SecretDelivery = {
  id: UuidV7;
  projectId: UuidV7;
  secretId: UuidV7;
  secretName: string;
  taskRunId: UuidV7;
  userId: UuidV7;
  machineId: string | null;
  deliveredAt: Date;
};

/** A secret's newest delivery, with the delivering machine's name when it still exists. */
export type LastSecretDelivery = {
  secretId: UuidV7;
  deliveredAt: Date;
  userId: UuidV7;
  machineId: string | null;
  machineName: string | null;
};

export const createSecretDelivery = (
  props: Omit<SecretDelivery, "id">,
): SecretDelivery => ({ id: createUuidV7(), ...props });
