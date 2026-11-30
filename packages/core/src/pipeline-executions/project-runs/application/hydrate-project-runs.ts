import { toStartedBy } from "@scarn/core/common/contracts/started-by";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import type { TaskSummaryReader } from "@scarn/core/tasks/task/application/task-summary-reader";
import { taskLatestOf } from "@scarn/core/tasks/task/application/task-summary-mapper";
import type { ProjectRunContract } from "../contracts/project-runs-contracts";
import {
  hydratePipelineRuns,
  type HydratedRun,
  type HydratePipelineRunsDeps,
} from "./hydrate-pipeline-runs";
import {
  conversationTaskStatusLine,
  conversationTaskTitle,
  projectRunHref,
  scheduledTaskTitle,
  standaloneTaskOutcome,
  standaloneTaskTitle,
  standaloneTaskType,
  standaloneTaskWhatRan,
} from "./project-run-fields";
import { deriveProjectRunStatus } from "./project-run-status";
import type {
  ProjectRunKeyRecord,
  ProjectRunsReader,
} from "./project-runs-reader";

export type HydrateProjectRunsDeps = HydratePipelineRunsDeps & {
  projectRunsReader: ProjectRunsReader;
  taskSummaryReader: Pick<TaskSummaryReader, "loadByTaskIds">;
  usernameReader: Pick<UsernameReader, "loadUsernamesByUserId">;
};

const hydrateTasks = async (
  keys: readonly ProjectRunKeyRecord[],
  viewerUserId: UuidV7 | null,
  deps: HydrateProjectRunsDeps,
): Promise<Map<UuidV7, HydratedRun>> => {
  if (keys.length === 0) {
    return new Map();
  }
  const taskIds = keys.map((key) => key.id);
  const keysById = new Map(keys.map((key) => [key.id, key]));
  const [records, latestRuns, conversations] = await Promise.all([
    deps.taskSummaryReader.loadByTaskIds(taskIds, deps.dbExecutor),
    deps.projectRunsReader.loadLatestTaskRuns(taskIds, deps.dbExecutor),
    deps.projectRunsReader.loadTaskConversations(taskIds, deps.dbExecutor),
  ]);
  return new Map(
    records.flatMap((record) => {
      const key = keysById.get(record.id);
      if (!key) {
        return [];
      }
      const conversation =
        record.workItem === null ? conversations.get(record.id) : undefined;
      const status = deriveProjectRunStatus({
        type: "task",
        status: record.status,
        waitingOnYou:
          viewerUserId !== null &&
          record.waitingOnUserIds.includes(viewerUserId),
        conversationClosed: conversation?.status === "closed",
      });
      const waitingOnUserIds =
        status === "needs-you" || status === "waiting"
          ? record.waitingOnUserIds
          : [];
      const waitingOnYou = status === "needs-you";
      const type = standaloneTaskType(record);
      const hydrated: HydratedRun = {
        type,
        id: record.id,
        href: projectRunHref(type, record.id),
        title: conversation
          ? conversationTaskTitle(conversation.firstPersonMessage)
          : standaloneTaskTitle({
              stepDefinition: record.stepDefinition,
              prompt: record.prompt,
              workItemTitle:
                record.workItem?.title ??
                scheduledTaskTitle(
                  record.startedByAutomation,
                  record.startedBySchedule,
                ),
            }),
        whatRan: standaloneTaskWhatRan(record),
        workItem: key.workItem,
        status,
        statusLine: conversation
          ? conversationTaskStatusLine(conversation.lastAgentMessage)
          : (taskLatestOf(record)?.text ?? ""),
        outcome: standaloneTaskOutcome({
          status: record.status,
          latestRun: latestRuns.get(record.id) ?? null,
        }),
        openNodeIds: [],
        waitingOnYou,
        waitingOnUserIds,
        starterUserId: record.startedByUserId,
        startedBy: (usernames, starterUserId) =>
          toStartedBy(
            {
              userId: starterUserId,
              automation: record.startedByAutomation,
              schedule: record.startedBySchedule,
            },
            usernames,
          ),
        createdAt: record.createdAt.toISOString(),
        updatedAt: conversation
          ? new Date(key.updatedAt).toISOString()
          : record.updatedAt.toISOString(),
      };
      return [[record.id, hydrated] as const];
    }),
  );
};

/**
 * Builds each page row from its kind's facts with the same derivations the
 * detail views use, in page order. Rows deleted since the page was read are
 * dropped.
 */
export const hydrateProjectRuns = async (
  keys: readonly ProjectRunKeyRecord[],
  viewerUserId: UuidV7 | null,
  deps: HydrateProjectRunsDeps,
): Promise<ProjectRunContract[]> => {
  const ofType = (...types: ProjectRunKeyRecord["type"][]) =>
    keys.filter((key) => types.includes(key.type));
  const [pipelines, standalone] = await Promise.all([
    hydratePipelineRuns(ofType("pipeline"), viewerUserId, deps),
    hydrateTasks(ofType("step", "task"), viewerUserId, deps),
  ]);
  const rows = keys.flatMap((key) => {
    const row = (key.type === "pipeline" ? pipelines : standalone).get(key.id);
    return row ? [row] : [];
  });
  const usernames = await deps.usernameReader.loadUsernamesByUserId(
    [
      ...new Set(
        rows.flatMap((row) =>
          row.starterUserId === null
            ? row.waitingOnUserIds
            : [row.starterUserId, ...row.waitingOnUserIds],
        ),
      ),
    ],
    deps.dbExecutor,
  );
  return rows.map(({ waitingOnUserIds, starterUserId, startedBy, ...row }) => ({
    ...row,
    waitingOn: waitingOnUserIds.map((userId) => ({
      userId,
      username: usernames.get(userId)?.username ?? null,
    })),
    startedBy: startedBy(usernames, starterUserId),
  }));
};
