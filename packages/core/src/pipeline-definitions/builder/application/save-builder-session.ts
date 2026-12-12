import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  saveSessionSetupInTx,
  type SaveSessionSetupDeps,
} from "@scarn/core/pipeline-definitions/setup/application/save-session-setup";
import {
  saveBuilderSessionInputSchema,
  type SaveBuilderSessionInput,
  type SaveBuilderSessionSetupResult,
} from "../contracts/save-builder-session-contracts";
import { lockBuilderSession } from "./builder-session";

export type { SaveSessionSetupDeps as SaveBuilderSessionDeps };

/**
 * `POST /projects/:projectId/builder/sessions/:sessionId/save`: Save (ADR
 * 0029 decision 5, setups-and-library decisions 33–35). In one
 * transaction, saves the session through a setup (`saveSessionSetupInTx`):
 * a library setup when its latest draft is exactly a library pick's build,
 * else a custom setup; makes the latest drafts active, owned by it, and
 * turns the automation on the first time, recording the caller as who
 * enabled it. Saving again with no newer drafts changes nothing. Needs
 * `pipelines:write`; a session that isn't a designer chat of the project
 * is not found.
 */
export const saveBuilderSession = async (
  input: SaveBuilderSessionInput,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: SaveSessionSetupDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<SaveBuilderSessionSetupResult> => {
  const { projectId, sessionId, baseKey } =
    saveBuilderSessionInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const run = async (tx: DbExecutor) => {
    await lockBuilderSession(projectId, sessionId, deps, tx);
    return await saveSessionSetupInTx(
      { projectId, sessionId, baseKey },
      userAuthz.actorId,
      deps,
      tx,
    );
  };
  const { createdPipelineId, ...saved } = dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
  if (createdPipelineId) {
    deps.analytics.capture(userAuthz.actorId, AnalyticsEvents.PipelineCreated, {
      project_id: projectId,
      pipeline_definition_id: createdPipelineId,
      via: "web",
    });
  }
  return saved;
};
