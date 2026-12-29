import type { ResponseOf } from "./api-responses";

/**
 * The log and artifact response bodies this package reads, taken from the
 * generated `ScarnClient` (see `./api-responses.ts`), plus the API's error
 * body and the conversation events a `conversation` log line carries.
 */

export type ApiErrorBody = {
  status: number;
  title?: string;
  detail?: string;
  /** The machine-readable refusal, e.g. `PIPELINE_RUN_ROUTE_ARGS_MISSING`. */
  code?: string;
  meta?: Record<string, unknown>;
};

/** `GET /task-runs/{id}/logs`. */
export type ReadTaskLogsResult = ResponseOf<"taskRuns", "readTaskLogs">;

export type LogLine = ReadTaskLogsResult["lines"][number];

export type TaskLogStream = LogLine["stream"];

export type LogLevel = LogLine["level"];

export const taskLogStreamValues = [
  "worker",
  "ai-server",
  "conversation",
] as const satisfies readonly TaskLogStream[];

const listsEveryStream: Exclude<
  TaskLogStream,
  (typeof taskLogStreamValues)[number]
> extends never
  ? true
  : false = true;
void listsEveryStream;

/** `GET /task-runs/{id}/logs/archive`. */
export type TaskLogArchive = ResponseOf<"taskRuns", "getTaskLogArchive">;

/** `GET /task-runs/{id}/artifacts/{artifactId}/download-url`. */
export type ArtifactDownloadUrl = ResponseOf<
  "taskRuns",
  "getArtifactDownloadUrl"
>;

export type ConversationRole = "user" | "assistant";
export type ConversationToolStatus =
  "pending" | "running" | "completed" | "error";

/** One event of a `conversation` log line's JSON content. */
export type ConversationEvent =
  | {
      kind: "message";
      id: string;
      role: ConversationRole;
      modelID?: string;
      createdMs: number;
    }
  | {
      kind: "text";
      messageId: string;
      partId: string;
      role: ConversationRole;
      text: string;
    }
  | { kind: "reasoning"; messageId: string; partId: string; text: string }
  | {
      kind: "tool";
      messageId: string;
      partId: string;
      callId: string;
      tool: string;
      status: ConversationToolStatus;
      title?: string;
      output?: string;
      error?: string;
    }
  | {
      kind: "step-finish";
      messageId: string;
      cost: number;
      tokens: { input: number; output: number; reasoning: number };
    }
  | { kind: "session-error"; message: string };
