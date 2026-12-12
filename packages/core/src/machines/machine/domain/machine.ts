import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/**
 * A user's CLI install (ADR 0028), keyed by `(userId, machineId)`. Whether it
 * is online comes from the work-signal Durable Object, not from this record.
 */

/** AI provider names and the default model; never credentials. */
export type MachineProviders = {
  ids: string[];
  defaultModel: string | null;
};

export type Machine = {
  userId: UuidV7;
  machineId: string;
  /** The hostname unless the user renamed it. */
  name: string;
  cliVersion: string | null;
  providers: MachineProviders;
  createdAt: Date;
  updatedAt: Date;
};

/** A machine linked to one project, with when it last polled for claims. */
export type ProjectMachine = Machine & {
  projectId: UuidV7;
  /** Null until the machine polls the project's claim route. */
  lastPolledAt: Date | null;
};

/**
 * What a worker reported about its machine with a token request. Null fields
 * were not sent and leave the stored value as it is; a new machine gets its
 * id as its name and no providers.
 */
export type MachineReport = {
  userId: UuidV7;
  machineId: string;
  name: string | null;
  cliVersion: string | null;
  providers: MachineProviders | null;
};

export const NO_MACHINE_PROVIDERS: MachineProviders = {
  ids: [],
  defaultModel: null,
};

/**
 * `machine_projects.last_polled_at` is written at most once per interval per
 * (machine, project), so a polling worker doesn't write on every claim.
 */
export const MACHINE_POLL_RECORD_INTERVAL_MS = 60 * 1000;
