import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import { createTaskRunArtifactRoutes } from "./task-run-artifacts";
import { createTaskRunArtifactFailureRoutes } from "./task-run-artifact-failures";
import { createTaskRunSessionRoutes } from "./task-run-sessions";
import { createTaskRunWorkItemRoutes } from "./task-run-work-items";
import { createTaskRunTaskReadRoutes } from "./task-run-task-reads";
import { createTaskRunPipelineDraftRoutes } from "./task-run-pipeline-drafts";
import { createTaskRunGitCredentialRoutes } from "./task-run-git-credentials";
import { createTaskRunRuntimeReadyRoutes } from "./task-run-runtime-ready";

/**
 * The `/task-runs/:taskRunId/…` routes a running Task's agent and runtime
 * call: session uploads, work item and Task reads, artifacts and git
 * credentials. Grouped on their own chain so `createTaskRunsRoutes` stays
 * short (see `createAppCore` on TS2589).
 */
export const createTaskRunAgentRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createTaskRunSessionRoutes(appContext))
    .use(createTaskRunWorkItemRoutes(appContext))
    .use(createTaskRunTaskReadRoutes(appContext))
    .use(createTaskRunArtifactRoutes(appContext))
    .use(createTaskRunArtifactFailureRoutes(appContext))
    .use(
      new Elysia()
        .use(createTaskRunPipelineDraftRoutes(appContext))
        .use(createTaskRunGitCredentialRoutes(appContext))
        .use(createTaskRunRuntimeReadyRoutes(appContext)),
    );
