/**
 * What a worker reports when its agent ends its turn with a yield. `message`
 * is the turn's final text; it is posted to the conversation, not stored on
 * the Task.
 */
export type TaskRunYield = {
  message: string;
  workBranch?: string | null | undefined;
  createdFromBranch?: string | null | undefined;
  headCommit?: string | null | undefined;
  sessionObjectKey?: string | null | undefined;
  /** Size in bytes of the exported session, as the worker uploaded it. */
  sessionSizeBytes?: number | null | undefined;
  sessionRestored?: boolean | null | undefined;
};
