"use client";

/**
 * One quiet line on whether a machine can pick up this project's work, for
 * the places that queue work (a queued chat, New task). It says only what the
 * server knows: a confirmed `offline` warns, `unknown` hedges, and teammates'
 * machines appear only as a count.
 */

import { SystemLine } from "@/components/executions/thread-parts";
import type { ProjectPresenceState } from "./use-project-presence";

export type MachinePresenceHint =
  | { kind: "offline" }
  | { kind: "unknown" }
  | { kind: "teammates"; count: number };

/** What to say about the project's machines; null when there's nothing to say. */
export function machinePresenceHint({
  status,
  presence,
  loaded,
}: Pick<
  ProjectPresenceState,
  "status" | "presence" | "loaded"
>): MachinePresenceHint | null {
  if (!loaded) return null;
  if (presence === "offline") return { kind: "offline" };
  if (presence === "unknown" || !status) return { kind: "unknown" };
  const mineOnline = status.mine.some((machine) => machine.online === true);
  if (!mineOnline && status.others.online > 0) {
    return { kind: "teammates", count: status.others.online };
  }
  return null;
}

export function teammatesOnlineLabel(count: number): string {
  return count === 1
    ? "1 teammate's machine online"
    : `${String(count)} teammates' machines online`;
}

const scarnWork = <code>scarn work</code>;

export function MachinePresenceLine({ hint }: { hint: MachinePresenceHint }) {
  switch (hint.kind) {
    case "offline":
      return (
        <SystemLine icon="○">
          No machine is online for this project. Run {scarnWork} in the repo.
        </SystemLine>
      );
    case "unknown":
      return (
        <SystemLine icon="?">
          We can&apos;t see your machines right now; if {scarnWork} is running,
          this will start.
        </SystemLine>
      );
    case "teammates":
      return (
        <SystemLine icon="●">{teammatesOnlineLabel(hint.count)}</SystemLine>
      );
  }
}

/** The hint for `state`, or nothing. */
export function MachinePresence({
  state,
}: {
  state: Pick<ProjectPresenceState, "status" | "presence" | "loaded">;
}) {
  const hint = machinePresenceHint(state);
  return hint ? <MachinePresenceLine hint={hint} /> : null;
}
