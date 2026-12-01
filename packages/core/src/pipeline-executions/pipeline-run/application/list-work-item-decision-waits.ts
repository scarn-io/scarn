import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  listWorkItemDecisionWaitsInputSchema,
  type ListWorkItemDecisionWaitsInput,
  type WorkItemDecisionWaitContract,
} from "../contracts/pipeline-run-contracts";
import type { ProjectInboxWaitReader } from "./project-inbox-wait-reader";

/**
 * The waiting decision visits on a work item's unfinished runs, oldest
 * first, with the actions each offers. The work item page reads it in one
 * request instead of every waiting run's detail. Requires `executions:read`.
 */
export const listWorkItemDecisionWaits = async (
  input: ListWorkItemDecisionWaitsInput,
  deps: {
    userAuthz: UserAuthorizationService;
    projectInboxWaitReader: ProjectInboxWaitReader;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<WorkItemDecisionWaitContract[], ResourceNotFoundError>> => {
  const workItemId = parseUuidV7(
    listWorkItemDecisionWaitsInputSchema.parse(input),
  );
  const found = await deps.projectInboxWaitReader.listDecisionWaitsOnWorkItem(
    workItemId,
    deps.dbExecutor,
  );
  if (!found) {
    return Result.err(new ResourceNotFoundError("Work item", workItemId));
  }
  await deps.userAuthz.requireProjectPermission({
    projectId: found.projectId,
    permission: "executions:read",
    dbExecutor: deps.dbExecutor,
  });
  return Result.ok(
    found.waits.map((wait) => ({
      pipelineExecutionId: wait.pipelineRunId,
      visitId: wait.visitId,
      nodeId: wait.nodeId,
      title: wait.title,
      actions: wait.actions,
      waitingSince: wait.waitingSince,
    })),
  );
};
