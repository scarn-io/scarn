/**
 * The step page's one timeline: for each run of the step's thread, oldest
 * first, a divider for where it starts, the messages that steered it, its
 * work, the conversation messages it wrote (and the replies to them), and a
 * findings card when its visit's result came from it. Only the latest run's
 * work starts unfolded, so earlier runs read no logs until opened.
 */
import type {
  AnyJsonValue,
  ConversationMessageContract,
  NodeVisitContract,
} from "@scarn/api/frontend-contracts";
import { agentMessageBody } from "@scarn/core/conversations/conversation/domain/agent-message-body";
import type { StepThreadRun } from "./step-thread-model";

export type StepTimelineItem =
  | {
      type: "runStart";
      key: string;
      run: StepThreadRun;
      cause: string;
      latest: boolean;
    }
  | {
      type: "steer";
      key: string;
      run: StepThreadRun;
      message: ConversationMessageContract;
    }
  | { type: "work"; key: string; run: StepThreadRun; folded: boolean }
  | { type: "message"; key: string; message: ConversationMessageContract }
  | {
      type: "findings";
      key: string;
      run: StepThreadRun;
      visitId: string;
      result: AnyJsonValue;
      latest: boolean;
    };

export type StepTimelineItemType = StepTimelineItem["type"];

/**
 * Why a run started, as its divider says it: a new Task in the conversation
 * (a follow-up or a steer), a steering message, a retry of the same visit, a
 * continuation after the agent handed over, or a re-run.
 */
export function timelineRunCause(
  run: Pick<StepThreadRun, "runNumber" | "attemptNumber" | "taskCause">,
  previous: Pick<StepThreadRun, "status"> | null,
  steered: boolean,
): string {
  if (run.taskCause) return run.taskCause;
  if (steered) return "Retried with steering";
  if (run.runNumber === 1) return "Started by pipeline";
  if (run.attemptNumber > 1) return `Retry ${String(run.attemptNumber - 1)}`;
  if (previous?.status === "yielded") return "Continued after your reply";
  return "Re-run";
}

/**
 * The run a message belongs to: the one that wrote it, or for a person's or
 * the system's message (no `taskRunId`) the latest run created before it.
 * `null` when the message names a run outside the thread.
 */
function messageRunIndex(
  message: ConversationMessageContract,
  runs: readonly StepThreadRun[],
): number | null {
  if (message.taskRunId !== null) {
    const index = runs.findIndex((run) => run.taskRunId === message.taskRunId);
    return index === -1 ? null : index;
  }
  const at = Date.parse(message.createdAt);
  let found = 0;
  runs.forEach((run, index) => {
    if (Date.parse(run.createdAt) <= at) found = index;
  });
  return found;
}

/** A person's message that retried the step; shown before the run's work. */
const isSteer = (message: ConversationMessageContract): boolean =>
  message.kind === "steer" && message.authorKind === "person";

type VisitResult = Pick<NodeVisitContract, "id" | "result" | "resultTaskId">;

/**
 * Which agent messages the timeline shows: `"all"`, or `"unworked"`, only
 * those the runs' work doesn't already say.
 */
export type TimelineAgentMessages = "all" | "unworked";

/**
 * With `"unworked"`, whether `message` still needs its bubble: a person's or
 * the system's message, one carrying a grant request, or an agent message
 * its run's shown work doesn't end with. `workFinalText` maps a run to the
 * final text its work shows (`runFinalText`), `null` when it shows none
 * (logs missing, errored or empty). A run not in it hasn't reported: folded
 * work shows nothing yet, so its message stays; open work is still loading
 * and taken to end with the message, so the bubble doesn't flash.
 */
function showsAgentMessage(
  message: ConversationMessageContract,
  workFinalText: ReadonlyMap<string, string | null>,
  workFolded: boolean,
): boolean {
  if (message.authorKind !== "agent") return true;
  if (message.grantRequestId) return true;
  if (message.taskRunId === null) return true;
  const finalText = workFinalText.get(message.taskRunId);
  if (finalText === undefined) return workFolded;
  if (finalText === null) return true;
  return agentMessageBody(finalText).body !== message.body;
}

export function buildStepTimeline({
  runs,
  messages,
  visits,
  agentMessages = "all",
  workFinalText = new Map(),
}: {
  runs: readonly StepThreadRun[];
  /** The conversation's messages, oldest first. */
  messages: readonly ConversationMessageContract[];
  /** The visits whose results may belong to these runs. */
  visits: readonly VisitResult[];
  agentMessages?: TimelineAgentMessages;
  /** Per run, the final text its shown work ends with; see `showsAgentMessage`. */
  workFinalText?: ReadonlyMap<string, string | null>;
}): StepTimelineItem[] {
  const messagesByRun = runs.map((): ConversationMessageContract[] => []);
  const unplaced: ConversationMessageContract[] = [];
  for (const message of messages) {
    const index = runs.length === 0 ? null : messageRunIndex(message, runs);
    if (
      agentMessages === "unworked" &&
      !showsAgentMessage(
        message,
        workFinalText,
        index === null || index < runs.length - 1,
      )
    ) {
      continue;
    }
    if (index === null) unplaced.push(message);
    else messagesByRun[index]?.push(message);
  }

  const resultByTask = new Map(
    visits.flatMap((visit) =>
      visit.resultTaskId !== null && visit.result !== null
        ? [[visit.resultTaskId, visit] as const]
        : [],
    ),
  );
  const lastFindingsIndex = runs.reduce(
    (last, run, index) => (resultByTask.has(run.taskRunId) ? index : last),
    -1,
  );

  const messageItem = (
    message: ConversationMessageContract,
  ): StepTimelineItem => ({
    type: "message",
    key: `message:${message.id}`,
    message,
  });

  const items: StepTimelineItem[] = runs.flatMap((run, index) => {
    const latest = index === runs.length - 1;
    const runMessages = messagesByRun[index] ?? [];
    const steers = runMessages.filter(isSteer);
    const runItems: StepTimelineItem[] = [
      {
        type: "runStart",
        key: `runStart:${run.taskRunId}`,
        run,
        cause: timelineRunCause(
          run,
          runs[index - 1] ?? null,
          steers.length > 0,
        ),
        latest,
      },
      ...steers.map((message): StepTimelineItem => ({
        type: "steer",
        key: `steer:${message.id}`,
        run,
        message,
      })),
      {
        type: "work",
        key: `work:${run.taskRunId}`,
        run,
        folded: !latest,
      },
      ...runMessages.filter((message) => !isSteer(message)).map(messageItem),
    ];
    const visit = resultByTask.get(run.taskRunId);
    if (visit && visit.result !== null) {
      runItems.push({
        type: "findings",
        key: `findings:${visit.id}`,
        run,
        visitId: visit.id,
        result: visit.result,
        latest: index === lastFindingsIndex,
      });
    }
    return runItems;
  });

  return [...items, ...unplaced.map(messageItem)];
}
