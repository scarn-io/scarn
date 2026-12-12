import { RECENT_CLAIM_POLL_WINDOW_MS } from "@scarn/shared-core/work-polling";
import type { ProjectMachine } from "./machine";

/**
 * Whether a project has a machine able to pick up work (ADR 0028). `unknown`
 * means the server can't tell, and only a confirmed `offline` may block or
 * warn.
 */
export type Presence = "online" | "offline" | "unknown";

/**
 * Why presence can't be confirmed for the whole project: push isn't
 * configured, the org is over its push meter, or the work-signal DO couldn't
 * be read. A recently polling machine without a socket makes only that
 * machine unknown, so it isn't listed here.
 */
export type PresenceBlindSpot =
  | "push_not_configured"
  | "push_meter_exceeded"
  | "signal_unavailable";

/**
 * A machine's own state: `true` with a live socket, `null` when it can't be
 * told (a project blind spot, or it polled claims recently without a
 * socket), else `false`.
 */
export type MachineOnline = boolean | null;

export type ProjectPresenceInput = {
  machines: readonly ProjectMachine[];
  /** Machine ids with a live socket, or null when the DO read was unavailable. */
  connectedMachineIds: readonly string[] | null;
  pushConfigured: boolean;
  pushMeterExceeded: boolean;
  now: Date;
};

export type MachinePresence = { machine: ProjectMachine; online: MachineOnline };

export type ProjectPresence = {
  presence: Presence;
  machines: MachinePresence[];
};

const blindSpotOf = (
  input: ProjectPresenceInput,
): PresenceBlindSpot | null => {
  if (!input.pushConfigured) return "push_not_configured";
  if (input.pushMeterExceeded) return "push_meter_exceeded";
  if (input.connectedMachineIds === null) return "signal_unavailable";
  return null;
};

const polledRecently = (machine: ProjectMachine, now: Date): boolean =>
  machine.lastPolledAt !== null &&
  now.getTime() - machine.lastPolledAt.getTime() < RECENT_CLAIM_POLL_WINDOW_MS;

/**
 * Derives each machine's state and the project's presence. A machine is
 * matched to a socket by machine id alone, since the DO doesn't know the
 * user; two users' rows with the same id are both online.
 *
 * Online if any machine is online; else unknown when there is a blind spot
 * or any machine polled claims in the last `RECENT_CLAIM_POLL_WINDOW_MS`;
 * else offline.
 */
export const deriveProjectPresence = (
  input: ProjectPresenceInput,
): ProjectPresence => {
  const blindSpot = blindSpotOf(input);
  const connected = new Set(input.connectedMachineIds ?? []);
  const machines = input.machines.map((machine): MachinePresence => {
    if (connected.has(machine.machineId)) return { machine, online: true };
    if (blindSpot !== null || polledRecently(machine, input.now)) {
      return { machine, online: null };
    }
    return { machine, online: false };
  });

  const presence: Presence = machines.some((m) => m.online === true)
    ? "online"
    : blindSpot !== null || machines.some((m) => m.online === null)
      ? "unknown"
      : "offline";
  return { presence, machines };
};
