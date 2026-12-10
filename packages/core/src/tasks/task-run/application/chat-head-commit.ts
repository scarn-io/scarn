import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";

/**
 * The `headCommit` a run's completion or yield stores (decision 6 of
 * `docs/plans/explicit-chats.md`): the reported one for a chat run that
 * reported its `workBranch`, else null. Another Task's report is ignored.
 */
export const chatHeadCommit = (
  task: Pick<TaskEntity, "chatConfig"> | null,
  input: { workBranch?: string | null; headCommit?: string | null },
): string | null =>
  task?.chatConfig && input.workBranch ? (input.headCommit ?? null) : null;
