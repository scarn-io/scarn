import {
  toStartedBy,
  type StartedByContract,
} from "@scarn/core/common/contracts/started-by";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import {
  deriveDisplayStatus,
  deriveWaitingFor,
  openNodeIdsOf,
} from "../../pipeline-run/application/pipeline-run-display-status";
import type {
  PipelineRunSummaryReader,
  PipelineRunSummaryRecord,
} from "../../pipeline-run/application/pipeline-run-summary-reader";
import {
  loadSlackRunStarts,
  type SlackRunStartReader,
} from "../../pipeline-run/application/slack-run-start-reader";
import type { ProjectRunContract } from "../contracts/project-runs-contracts";
import { projectRunHref } from "./project-run-fields";
import {
  deriveProjectRunStatus,
  pipelineRunWaitingOn,
} from "./project-run-status";
import {
  pipelineRunOutcome,
  pipelineRunStatusLine,
  type ProjectRunVisitFacts,
} from "./project-run-status-line";
import type {
  ProjectRunKeyRecord,
  ProjectRunsReader,
} from "./project-runs-reader";

export type HydratePipelineRunsDeps = {
  pipelineRunSummaryReader: PipelineRunSummaryReader;
  projectRunsReader: Pick<ProjectRunsReader, "loadOpenQuestionBodies">;
  pipelineGraphVersionRepo: Pick<PipelineGraphVersionRepo, "loadMany">;
  automationRepo: Pick<AutomationRepo, "loadMany">;
  slackRunStartReader: SlackRunStartReader;
  dbExecutor?: DbExecutor | undefined;
};

export type Usernames = ReadonlyMap<UuidV7, { username: string | null }>;

/** A row before its people's usernames are read in one batch. */
export type HydratedRun = Omit<
  ProjectRunContract,
  "waitingOn" | "startedBy"
> & {
  waitingOnUserIds: UuidV7[];
  starterUserId: UuidV7 | null;
  startedBy: (
    usernames: Usernames,
    starterUserId: UuidV7 | null,
  ) => ProjectRunContract["startedBy"];
};

const visitFacts = (
  run: PipelineRunSummaryRecord,
  questionBodies: ReadonlyMap<UuidV7, string>,
): ProjectRunVisitFacts[] =>
  run.visits.map((visit) => ({
    nodeId: visit.nodeId,
    nodeKind: visit.nodeKind,
    status: visit.status,
    error: visit.error,
    taskRunning: visit.latestTaskRunStatus === "running",
    openQuestionBody: questionBodies.get(visit.id) ?? null,
  }));

const loadSupport = async (
  runs: readonly PipelineRunSummaryRecord[],
  deps: HydratePipelineRunsDeps,
) => {
  const automationIds = runs.flatMap((run) =>
    !run.triggeredByUserId && run.startedByAutomationId
      ? [run.startedByAutomationId]
      : [],
  );
  const [versions, automations, slackStarts] = await Promise.all([
    deps.pipelineGraphVersionRepo.loadMany(
      [...new Set(runs.map((run) => run.pipelineGraphVersionId))],
      deps.dbExecutor,
    ),
    deps.automationRepo.loadMany([...new Set(automationIds)], deps.dbExecutor),
    loadSlackRunStarts(runs, deps.slackRunStartReader, deps.dbExecutor),
  ]);
  return {
    documents: new Map<string, PipelineDocument>(
      versions.map((version) => [version.id, version.definitionJson]),
    ),
    automations: new Map(
      automations.map((automation) => [automation.id, automation]),
    ),
    slackStarts,
  };
};

/**
 * The pipeline rows of a page, from each run's summary (no visit documents,
 * lanes or full Task runs) with the derivations the detail view
 * (`GET /pipeline-executions/:id`) uses.
 */
export const hydratePipelineRuns = async (
  keys: readonly ProjectRunKeyRecord[],
  viewerUserId: UuidV7 | null,
  deps: HydratePipelineRunsDeps,
): Promise<Map<UuidV7, HydratedRun>> => {
  if (keys.length === 0) {
    return new Map();
  }
  const runIds = keys.map((key) => key.id);
  const [runs, questionBodies] = await Promise.all([
    deps.pipelineRunSummaryReader.loadMany(runIds, deps.dbExecutor),
    deps.projectRunsReader.loadOpenQuestionBodies(runIds, deps.dbExecutor),
  ]);
  const { documents, automations, slackStarts } = await loadSupport(
    [...runs.values()],
    deps,
  );
  return new Map(
    keys.flatMap((key) => {
      const run = runs.get(key.id);
      if (!run) {
        return [];
      }
      const document = documents.get(run.pipelineGraphVersionId) ?? null;
      const latestTaskRunning = new Map(
        run.visits.map((visit) => [
          visit.id as string,
          visit.latestTaskRunStatus === "running",
        ]),
      );
      const waitingFor = deriveWaitingFor(run, document);
      const waiting = pipelineRunWaitingOn({
        waitingFor,
        waiterUserIds: key.runWaiterUserIds,
        viewerUserId,
      });
      const status = deriveProjectRunStatus({
        type: "pipeline",
        status: deriveDisplayStatus(
          run,
          (visitId) => latestTaskRunning.get(visitId) ?? false,
        ),
        waitingFor,
        endNodeId: run.endNodeId,
        waitingOnYou: waiting.waitingOnYou,
      });
      const lineFacts = {
        status,
        visits: visitFacts(run, questionBodies),
        document,
        endNodeId: run.endNodeId,
        error: run.error,
      };
      const automation = run.startedByAutomationId
        ? (automations.get(run.startedByAutomationId) ?? null)
        : null;
      const integration = slackStarts.get(run.id)?.integration ?? null;
      const hydrated: HydratedRun = {
        type: "pipeline",
        id: run.id,
        href: projectRunHref("pipeline", run.id),
        title: key.workItem?.title ?? key.whatRanName,
        whatRan: {
          kind: "pipeline",
          id: run.pipelineGraphId,
          name: key.whatRanName,
        },
        workItem: key.workItem,
        status,
        statusLine: pipelineRunStatusLine(lineFacts),
        outcome: pipelineRunOutcome(lineFacts),
        openNodeIds: openNodeIdsOf(run.visits),
        waitingOnYou: waiting.waitingOnYou,
        waitingOnUserIds: waiting.waitingOnUserIds,
        starterUserId: run.triggeredByUserId,
        startedBy: (usernames, starterUserId): StartedByContract =>
          toStartedBy(
            { userId: starterUserId, automation, integration },
            usernames,
          ),
        createdAt: run.createdAt.toISOString(),
        updatedAt: run.updatedAt.toISOString(),
      };
      return [[run.id, hydrated] as const];
    }),
  );
};
