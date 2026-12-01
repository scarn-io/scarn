"use client";

/**
 * A Task's page in the Runs tab: the Task page, for every Task (a chat, a
 * work-item Task, a scheduled one or a pipeline step's). It brings its own
 * back link and sidebar, so no run header sits above it.
 */

import { TaskPage } from "@/components/tasks/task-page";

export function RunTaskPage({
  projectId,
  taskId,
}: {
  projectId: string;
  taskId: string;
}) {
  return <TaskPage taskId={taskId} projectId={projectId} />;
}
