/**
 * The work item changes an agent's tools record during a run
 * (`.scarn/work-item-changes.json`). The opencode plugin appends to it; the
 * worker sends the list with the run's completion, and the server checks and
 * applies it then. Nothing here is applied during the run.
 */
import { z } from "zod";

export const WORK_ITEM_CHANGES_RELATIVE_PATH = ".scarn/work-item-changes.json";

export const WORK_ITEM_CLOSE_REASONS = [
  "completed",
  "out_of_scope",
  "superseded",
] as const;

export type WorkItemCloseReason = (typeof WORK_ITEM_CLOSE_REASONS)[number];

export type WorkItemChange =
  | { kind: "label"; workItemId: string; add?: string[]; remove?: string[] }
  | {
      kind: "block";
      blockedWorkItemId: string;
      blockingWorkItemId: string;
      remove?: boolean;
    }
  | {
      kind: "describe";
      workItemId: string;
      description: string;
      descriptionVersion: number;
    }
  | { kind: "comment"; workItemId: string; body: string }
  | {
      kind: "close";
      workItemId: string;
      reason: WorkItemCloseReason;
      resolution?: string | null;
    };

/** The file's shape; each change is checked by the server when it is applied. */
export const workItemChangesFileSchema = z.object({
  changes: z.array(
    z.looseObject({
      kind: z.enum(["label", "block", "describe", "comment", "close"]),
    }),
  ),
});
