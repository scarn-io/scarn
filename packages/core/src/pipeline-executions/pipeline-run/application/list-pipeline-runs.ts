import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { toStartedBy } from "@scarn/core/common/contracts/started-by";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import type { WorkItemTitleReader } from "@scarn/core/work-items/work-item/application/work-item-title-reader";
import { parseWorkItemId } from "@scarn/core/work-items/work-item/domain/work-item-id";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import {
  countPipelineExecutionsQuerySchema,
  listPipelineExecutionsQuerySchema,
  type CountPipelineExecutionsQueryInput,
  type ListPipelineExecutionsQueryInput,
  type PaginatedPipelineExecutionSummariesContract,
  type PipelineExecutionCountContract,
  type PipelineExecutionSummaryContract,
} from "../contracts/pipeline-run-contracts";
import {
  deriveDisplayStatus,
  deriveWaitingFor,
  openNodeIdsOf,
} from "./pipeline-run-display-status";
import type {
  PipelineRunListFilter,
  PipelineRunListRecord,
  PipelineRunSummaryReader,
} from "./pipeline-run-summary-reader";
import {
  loadSlackRunStarts,
  type SlackRunStartReader,
} from "./slack-run-start-reader";

export type ListPipelineRunsDeps = {
  pipelineRunSummaryReader: Pick<PipelineRunSummaryReader, "listPage">;
  pipelineGraphVersionRepo: Pick<PipelineGraphVersionRepo, "loadMany">;
  workItemTitleReader: WorkItemTitleReader;
  usernameReader: UsernameReader;
  automationRepo: Pick<AutomationRepo, "loadMany">;
  slackRunStartReader: SlackRunStartReader;
  userAuthz: UserAuthorizationService;
  dbExecutor?: DbExecutor | undefined;
};

const iso = (value: Date | null): string | null =>
  value ? value.toISOString() : null;

const toSummaries = async (
  runs: readonly PipelineRunListRecord[],
  deps: ListPipelineRunsDeps,
): Promise<PipelineExecutionSummaryContract[]> => {
  if (runs.length === 0) {
    return [];
  }
  const userIds = runs.flatMap((run) =>
    run.triggeredByUserId ? [run.triggeredByUserId] : [],
  );
  const automationIds = runs.flatMap((run) =>
    !run.triggeredByUserId && run.startedByAutomationId
      ? [run.startedByAutomationId]
      : [],
  );
  const [versions, titles, usernames, automations, slackStarts] =
    await Promise.all([
      deps.pipelineGraphVersionRepo.loadMany(
        [...new Set(runs.map((run) => run.pipelineGraphVersionId))],
        deps.dbExecutor,
      ),
      deps.workItemTitleReader.loadTitlesByWorkItemIds(
        [
          ...new Set(
            runs.flatMap((run) =>
              run.workItemId === null ? [] : [parseWorkItemId(run.workItemId)],
            ),
          ),
        ],
        deps.dbExecutor,
      ),
      deps.usernameReader.loadUsernamesByUserId(userIds, deps.dbExecutor),
      deps.automationRepo.loadMany(
        [...new Set(automationIds)],
        deps.dbExecutor,
      ),
      loadSlackRunStarts(runs, deps.slackRunStartReader, deps.dbExecutor),
    ]);
  const documents = new Map<string, PipelineDocument>(
    versions.map((version) => [version.id, version.definitionJson]),
  );
  const automationsById = new Map(
    automations.map((automation) => [automation.id, automation]),
  );
  return runs.map((run) => {
    const latestTaskRunning = new Map(
      run.visits.map((visit) => [
        visit.id as string,
        visit.latestTaskRunStatus === "running",
      ]),
    );
    return {
      id: run.id,
      projectId: run.projectId,
      workItemId: run.workItemId,
      workItemTitle:
        run.workItemId === null
          ? null
          : (titles.get(parseWorkItemId(run.workItemId)) ?? ""),
      pipelineDefinitionId: run.pipelineGraphId,
      pipelineDefinitionVersionId: run.pipelineGraphVersionId,
      runStatus: run.status,
      status: deriveDisplayStatus(
        run,
        (visitId) => latestTaskRunning.get(visitId) ?? false,
      ),
      waitingFor: deriveWaitingFor(
        run,
        documents.get(run.pipelineGraphVersionId) ?? null,
      ),
      endNodeId: run.endNodeId,
      error: run.storedError,
      triggeredByUserId: run.triggeredByUserId,
      startedBy: toStartedBy(
        {
          userId: run.triggeredByUserId,
          automation: run.startedByAutomationId
            ? (automationsById.get(run.startedByAutomationId) ?? null)
            : null,
          integration: slackStarts.get(run.id)?.integration ?? null,
        },
        usernames,
      ),
      cancelledByUserId: run.cancelledByUserId,
      startedAt: iso(run.startedAt),
      completedAt: iso(run.completedAt),
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
      openNodeIds: openNodeIdsOf(run.visits),
    };
  });
};

const toFilter = (query: {
  projectId: PipelineRunListFilter["projectId"];
  pipelineId?: PipelineRunListFilter["pipelineGraphId"];
  workItemId?: PipelineRunListFilter["workItemId"];
  status?: PipelineRunListFilter["status"];
}): PipelineRunListFilter => ({
  projectId: query.projectId,
  pipelineGraphId: query.pipelineId,
  workItemId: query.workItemId,
  status: query.status,
});

/**
 * A page of a project's runs. Filters (display status included), order and
 * paging run in SQL on the summary reader, so only the page's runs are read.
 */
export const listPipelineRunsByProjectId = async (
  queryInput: ListPipelineExecutionsQueryInput,
  deps: ListPipelineRunsDeps,
): Promise<PaginatedPipelineExecutionSummariesContract> => {
  const query = listPipelineExecutionsQuerySchema.parse(queryInput);
  await deps.userAuthz.requireProjectPermission({
    projectId: query.projectId,
    permission: "executions:read",
    dbExecutor: deps.dbExecutor,
  });

  const { records, total } = await deps.pipelineRunSummaryReader.listPage(
    {
      ...toFilter(query),
      sort: query.sort,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    },
    deps.dbExecutor,
  );
  return {
    items: await toSummaries(records, deps),
    pagination: { page: query.page, pageSize: query.pageSize, total },
  };
};

/** How many of a project's runs match, as `listPipelineRunsByProjectId` totals them. */
export const countPipelineRunsByProjectId = async (
  queryInput: CountPipelineExecutionsQueryInput,
  deps: {
    pipelineRunSummaryReader: Pick<PipelineRunSummaryReader, "count">;
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<PipelineExecutionCountContract> => {
  const query = countPipelineExecutionsQuerySchema.parse(queryInput);
  await deps.userAuthz.requireProjectPermission({
    projectId: query.projectId,
    permission: "executions:read",
    dbExecutor: deps.dbExecutor,
  });
  return {
    total: await deps.pipelineRunSummaryReader.count(
      toFilter(query),
      deps.dbExecutor,
    ),
  };
};
