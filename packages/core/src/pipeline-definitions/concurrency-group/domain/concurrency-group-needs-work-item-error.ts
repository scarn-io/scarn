import { CoreValidationError } from "@scarn/core/lib/errors";

/**
 * A schedule rule names a `per: "workItem"` named group (422): a scheduled
 * Task has no work item, so it could never join it.
 */
export class ConcurrencyGroupNeedsWorkItemError extends CoreValidationError {
  constructor(input: { name: string; scheduleKey: string }) {
    super(
      `Schedule rule "${input.scheduleKey}" can't join concurrency group "${input.name}": it is per work item, and a scheduled Task has no work item. Use a group with per: "project".`,
      "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
      { name: input.name, scheduleKey: input.scheduleKey },
    );
  }
}
