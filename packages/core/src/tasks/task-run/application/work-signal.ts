/**
 * Push hint to idle workers that a project may have claimable work. Postgres
 * stays the source of truth: a missed or spurious notify only changes how soon
 * a worker polls. Implementations must never reject.
 */
export interface WorkSignal {
  notify(projectId: string): Promise<void>;
}

/**
 * The machine ids (`mid`) holding a live push socket for a project, or
 * `unavailable` when the work-signal Worker can't be asked (push not
 * configured, an error or a timeout). Implementations must never reject.
 */
export type ConnectedMachinesRead =
  | { status: "ok"; machineIds: string[] }
  | { status: "unavailable" };

/** Reads which machines are connected to a project's work-signal DO (ADR 0028). */
export interface WorkSignalPresence {
  readConnectedMachines(projectId: string): Promise<ConnectedMachinesRead>;
}

/**
 * Where workers connect for push wake-ups, and the secret their connect tokens
 * are signed with. Null in `AppContext` when push is not configured.
 */
export type WorkSignalConnectionConfig = {
  url: string;
  tokenSecret: string;
};
