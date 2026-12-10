import { describeApiError } from "./lib/api-errors";
import type { LogLine, TaskLogStream } from "./lib/api-types";
import type { TaskRunDetail } from "./lib/task-api-types";
import type { TaskRunDebugClient } from "./lib/task-run-debug-client";
import { loadTaskLogLines, readLiveLogLines } from "./load-task-log-lines";
import { compareRunPlace, formatRunPlace } from "./run-place";

/**
 * The reads behind `scarn logs`: resolve a Task run (directly, or as a
 * Task's latest run or a run picked by turn and attempt), load its log lines,
 * and poll the live feed for `--follow`. `./format-task-run-logs.ts` renders the result.
 */

export type ResolveTaskRunOptions = {
  client: TaskRunDebugClient;
  /** A Task run id, or a Task id. */
  id: string;
  /**
   * Picks the Task's run of this turn (its latest attempt, or `attempt`);
   * `id` must then be a Task id.
   */
  turn?: number;
  attempt?: number;
};

/**
 * Resolves `id` to a Task run: the run itself when it is a Task run id,
 * otherwise the Task's latest run (or the run of `turn` and `attempt`, among
 * the latest runs `GET /tasks/{id}/runs` lists).
 */
export async function resolveTaskRun(
  options: ResolveTaskRunOptions,
): Promise<TaskRunDetail> {
  const { client, id, turn, attempt } = options;
  if (turn === undefined) {
    const direct = await client.taskRuns.getTaskRun({
      path: { taskRunId: id },
    });
    if (direct.error === undefined) return direct.data;
    if (direct.error.status !== 404) {
      throw new Error(
        `Could not load Task run ${id}: ${describeApiError(direct.error)}`,
      );
    }
  }

  const runs = await client.tasks.getTaskRuns({
    path: { taskId: id },
  });
  if (runs.error?.status === 404) {
    throw new Error(
      turn === undefined
        ? `No Task run or Task with id ${id}.`
        : `Task ${id} not found (--turn needs a Task id).`,
    );
  }
  if (runs.error !== undefined) {
    throw new Error(
      `Could not load the runs of Task ${id}: ${describeApiError(runs.error)}`,
    );
  }
  if (runs.data.length === 0) throw new Error(`Task ${id} has no runs yet.`);

  const sorted = [...runs.data].sort(compareRunPlace);
  const picked =
    turn === undefined
      ? sorted.at(-1)
      : sorted
          .filter(
            (run) =>
              run.turn === turn &&
              (attempt === undefined || run.attempt === attempt),
          )
          .at(-1);
  if (picked === undefined) {
    const places = sorted.map(formatRunPlace).join(", ");
    const wanted =
      attempt === undefined
        ? `turn ${String(turn)}`
        : formatRunPlace({ turn: turn ?? 0, attempt });
    throw new Error(`Task ${id} has no run of ${wanted} (runs: ${places}).`);
  }
  const detail = await client.taskRuns.getTaskRun({
    path: { taskRunId: picked.id },
  });
  if (detail.error !== undefined) {
    throw new Error(
      `Could not load Task run ${picked.id}: ${describeApiError(detail.error)}`,
    );
  }
  return detail.data;
}

export type GatheredTaskRunLogs = {
  run: TaskRunDetail;
  /** Where the lines came from: the archive once the run has finished, the
   * live feed while it runs (or before a finished run is archived). */
  source: "archive" | "live";
  requestedStream: TaskLogStream | "all";
  /** The run's lines on the requested stream(s), in `seq` order. */
  lines: LogLine[];
  /** The live-feed cursor to follow from (the highest `seq` read). */
  nextOffset: number;
};

/** Keeps the lines of one stream, or every line for `"all"`. */
export function filterByStream(
  lines: readonly LogLine[],
  stream: TaskLogStream | "all",
): LogLine[] {
  return stream === "all"
    ? [...lines]
    : lines.filter((line) => line.stream === stream);
}

function highestSeq(lines: readonly LogLine[]): number {
  return lines.reduce((highest, line) => Math.max(highest, line.seq), 0);
}

/**
 * Loads a Task run's log lines. A finished run whose archive is not
 * available yet falls back to the live feed; if that is empty too, the
 * archive's reason is the error.
 */
export async function gatherTaskRunLogs(options: {
  client: TaskRunDebugClient;
  run: TaskRunDetail;
  stream: TaskLogStream | "all";
}): Promise<GatheredTaskRunLogs> {
  const { client, run, stream } = options;
  const loaded = await loadTaskLogLines(client, {
    id: run.id,
    completedAt: run.completedAt,
  });
  if (!("unavailable" in loaded)) {
    return {
      run,
      source: loaded.source,
      requestedStream: stream,
      lines: filterByStream(loaded.lines, stream),
      nextOffset: highestSeq(loaded.lines),
    };
  }
  if (run.completedAt !== null) {
    const live = await readLiveLogLines(client, run.id, 0);
    if (!("unavailable" in live) && live.lines.length > 0) {
      return {
        run,
        source: "live",
        requestedStream: stream,
        lines: filterByStream(live.lines, stream),
        nextOffset: live.nextOffset,
      };
    }
  }
  throw new Error(`Logs for Task run ${run.id}: ${loaded.unavailable}`);
}

/** How often `--follow` polls the live feed. */
export const FOLLOW_INTERVAL_MS = 2_000;

export type FollowTaskRunLogsOptions = {
  client: TaskRunDebugClient;
  taskRunId: string;
  stream: TaskLogStream | "all";
  /** The cursor to start after, from {@link GatheredTaskRunLogs.nextOffset}. */
  from: number;
  sleep: (ms: number) => Promise<void>;
  intervalMs?: number;
  /** Receives each poll's new lines on the requested stream(s). */
  onLines: (lines: LogLine[]) => void;
};

/**
 * Polls the live feed after `from` every `intervalMs` until the run is
 * terminal and archived. Resolves to every line it read.
 */
export async function followTaskRunLogs(
  options: FollowTaskRunLogsOptions,
): Promise<LogLine[]> {
  const { client, taskRunId, stream, sleep, onLines } = options;
  const intervalMs = options.intervalMs ?? FOLLOW_INTERVAL_MS;
  const followed: LogLine[] = [];
  let cursor = options.from;
  for (;;) {
    const page = await readLiveLogLines(client, taskRunId, cursor);
    if ("unavailable" in page) throw new Error(page.unavailable);
    cursor = page.nextOffset;
    const lines = filterByStream(page.lines, stream);
    followed.push(...lines);
    if (lines.length > 0) onLines(lines);
    if (page.complete) return followed;
    await sleep(intervalMs);
  }
}
