import { taskRunPath } from "@scarn/shared-core/task-run-path";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { OrgRepo } from "@scarn/core/organizations/organization/application/org-repo";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import { resolveProjectOwnerUsernames } from "@scarn/core/projects/project/application/resolve-project-owner-usernames";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import type { TaskRunPipelineStep } from "./task-run-step-key-reader";

export type RunLocationDeps = {
  orgRepo: OrgRepo;
  usernameReader: UsernameReader;
  /** The app's base URL without a trailing slash; null when unset. */
  appUrl: string | null;
};

type RunLocation = Pick<TaskRunWorkerContextContract, "projectPath" | "run">;

/**
 * Where a run is in the web app: its project's path, its Task and pipeline
 * ids, and the absolute link to it. The link names the Task, never the
 * attempt, so every retry and continuation of a Task shares one.
 */
export const resolveRunLocation = (
  { taskId }: { taskId: UuidV7 },
  {
    project,
    ownerUsername,
    pipelineStep,
    appUrl,
  }: {
    project: { slug: string };
    ownerUsername: string | undefined;
    pipelineStep: TaskRunPipelineStep | null;
    appUrl: string | null;
  },
): RunLocation => {
  const pipelineRunId = pipelineStep?.pipelineRunId ?? null;
  const nodeId = pipelineStep?.nodeId ?? null;
  const ids = { taskId, pipelineRunId, nodeId };
  if (!ownerUsername) {
    return { projectPath: null, run: { ...ids, taskRunUrl: null } };
  }
  const path = taskRunPath(
    (...segments) =>
      [ownerUsername, project.slug, ...segments]
        .map((segment) => `/${encodeURIComponent(segment)}`)
        .join(""),
    { id: taskId, pipelineRunId, nodeId },
  );
  return {
    projectPath: `${ownerUsername}/${project.slug}`,
    run: { ...ids, taskRunUrl: appUrl === null ? null : `${appUrl}${path}` },
  };
};

/** `resolveRunLocation` with the project owner's current username. */
export const loadRunLocation = async (
  run: { taskId: UuidV7 },
  project: ProjectEntity,
  pipelineStep: TaskRunPipelineStep | null,
  { orgRepo, usernameReader, appUrl }: RunLocationDeps,
): Promise<RunLocation> => {
  const usernames = await resolveProjectOwnerUsernames([project], {
    orgRepo,
    usernameReader,
  });
  return resolveRunLocation(run, {
    project,
    ownerUsername: usernames.get(project.id),
    pipelineStep,
    appUrl,
  });
};
