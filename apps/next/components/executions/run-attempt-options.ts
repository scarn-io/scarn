/**
 * What the attempt picker lists, and the run header's row for an earlier
 * attempt: the outcome that attempt ended with instead of the run's.
 */
import type {
  PipelineExecutionContract,
  PipelineVersionContract,
  ProjectMemberContract,
  RunAttemptContract,
} from "@scarn/api/frontend-contracts";
import type { ProjectRunStatus } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import { runNowByText, startedByText } from "@/components/runs/run-row-parts";
import type { ProjectRun } from "@/components/runs/runs-api";
import { lastMatching } from "./execution-step-items";
import { formatClockTime, formatShortDate } from "./format-datetime";
import { latestAttemptNumber } from "./run-attempt-view";

export type AttemptOption = {
  number: number;
  status: ProjectRunStatus;
  startedAt: string | null;
  startedByUserId: string | null;
};

/** As the Runs list reads a run: a failure at a fail node is `ended`. */
function outcomeStatus(
  status: PipelineExecutionContract["status"] | RunAttemptContract["status"],
  endNodeId: string | null,
): ProjectRunStatus {
  switch (status) {
    case "active":
      return "running";
    case "succeeded":
      return "done";
    case "failed":
      return endNodeId === null ? "failed" : "ended";
    default:
      return status;
  }
}

/**
 * The run's attempts, newest first. The latest one reads the status of the
 * run's Runs-list row, once that has loaded and while it's about this run as
 * loaded.
 */
export function attemptOptions(
  run: PipelineExecutionContract,
  row: Pick<ProjectRun, "status" | "updatedAt"> | null,
): AttemptOption[] {
  const latest = latestAttemptNumber(run);
  const currentStatus =
    row && isRowOfRun(row, run)
      ? row.status
      : outcomeStatus(run.status, run.endNodeId);
  if (run.attempts.length === 0) {
    return [
      {
        number: latest,
        status: currentStatus,
        startedAt: run.startedAt,
        startedByUserId: null,
      },
    ];
  }
  return run.attempts
    .map((attempt) => ({
      number: attempt.number,
      status:
        attempt.number === latest
          ? currentStatus
          : outcomeStatus(attempt.status, attempt.endNodeId),
      startedAt: attempt.startedAt,
      startedByUserId: attempt.startedByUserId,
    }))
    .reverse();
}

const SETTLED_STATUSES = new Set<PipelineExecutionContract["status"]>([
  "succeeded",
  "failed",
  "cancelled",
]);

/**
 * Whether the run's row may speak for the loaded run. Once that has settled,
 * a row read at another moment can be about another attempt.
 */
export const isRowOfRun = (
  row: Pick<ProjectRun, "updatedAt">,
  run: Pick<PipelineExecutionContract, "status" | "updatedAt">,
): boolean =>
  !SETTLED_STATUSES.has(run.status) || row.updatedAt === run.updatedAt;

type Members = readonly Pick<ProjectMemberContract, "userId" | "username">[];

/** The person who started an attempt after the first, as a row's starter. */
export const attemptStartedBy = (
  userId: NonNullable<RunAttemptContract["startedByUserId"]>,
  members: Members,
): ProjectRun["startedBy"] => ({
  kind: "user",
  userId,
  username:
    members.find((member) => member.userId === userId)?.username ?? "someone",
});

/** Who started an attempt; the first one was started by what started the run. */
export function attemptStarterName(
  option: Pick<AttemptOption, "number" | "startedByUserId">,
  {
    startedBy,
    viewerUserId,
    members,
  }: {
    startedBy: PipelineExecutionContract["startedBy"];
    viewerUserId: string | null;
    members: Members;
  },
): string {
  const { startedByUserId } = option;
  if (startedByUserId !== null && startedByUserId === viewerUserId) {
    return "you";
  }
  const member = members.find(({ userId }) => userId === startedByUserId);
  if (member?.username) return member.username;
  const startedTheRun =
    option.number === 1 &&
    (startedByUserId === null ||
      (startedBy.kind === "user" && startedBy.userId === startedByUserId));
  if (!startedTheRun) return "someone";
  return startedBy.kind === "schedule" && startedBy.user !== null
    ? runNowByText(startedBy.user, viewerUserId)
    : startedByText(startedBy, viewerUserId);
}

/** "5:02 PM", or "Jun 5, 5:02 PM" when that wasn't today. */
export function attemptStartedText(
  startedAt: string | null,
  now: Date = new Date(),
): string | null {
  const time = formatClockTime(startedAt);
  if (startedAt === null || time === null) return null;
  return new Date(startedAt).toDateString() === now.toDateString()
    ? time
    : `${formatShortDate(startedAt) ?? ""}, ${time}`;
}

function failEndError(
  version: PipelineVersionContract | null,
  endNodeId: string,
): string | null {
  const nodes = version?.definition["nodes"] as
    Record<string, { error?: unknown } | undefined> | undefined;
  const label = nodes?.[endNodeId]?.error;
  return typeof label === "string" ? label : null;
}

function attemptOutcome(
  shown: PipelineExecutionContract,
  version: PipelineVersionContract | null,
): string | null {
  if (shown.status !== "failed") return null;
  if (shown.endNodeId !== null) {
    return failEndError(version, shown.endNodeId) ?? shown.error?.name ?? null;
  }
  const crashed = lastMatching(
    shown.visits,
    (visit) =>
      visit.status === "failed" &&
      visit.nodeKind !== "fail" &&
      visit.error !== null,
  );
  return shown.error?.name ?? crashed?.error?.name ?? null;
}

/** The run's row as an attempt (`shown`, its view) ended. */
export const attemptRunRow = (
  row: ProjectRun,
  shown: PipelineExecutionContract,
  version: PipelineVersionContract | null,
): ProjectRun => ({
  ...row,
  status: outcomeStatus(shown.status, shown.endNodeId),
  outcome: attemptOutcome(shown, version),
  updatedAt: shown.updatedAt,
});
