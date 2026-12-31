/**
 * The text of the `scarn/github-ci` check. A failed command's report travels
 * inside an error message the worker composes from the step's whole stderr and
 * stdout tails, so it is wrapped in markers that `checkSummary` looks for. The
 * markers hold the commit's SHA, so output that happens to contain another
 * run's markers isn't mistaken for this one's.
 */

/** GitHub's limit on a check run's `output.summary`, in characters. */
export const CHECK_SUMMARY_LIMIT = 65_535;

/** The most a failure report may take, well under the worker's 64K stderr tail. */
export const FAILURE_REPORT_LIMIT = 16_000;

export const FAILURE_OUTPUT_LINES = 50;

/** How many failure lines from before those a report quotes, and their length. */
const EARLIER_FAILURE_LINES = 20;
const FAILURE_LINE_LIMIT = 300;

/** How common test runners, compilers and shells start a line about a failure. */
const FAILURE_LINE =
  /^\s*(?:\(fail\) |FAIL(?:ED)?\b|--- FAIL|not ok\b|[✗✘×] |error(?:\[\w+\])?: |\w*Error: )|\berror TS\d+: |\bexited with code [1-9]/;
// eslint-disable-next-line no-control-regex
const COLOR_CODES = /\u001b\[[0-9;]*m/g;

/** How every report starts, which tells it from raw output holding the markers. */
const REPORT_OPENING = "This command";
const COMMAND_LIMIT = 1_000;
const BACKTICK_RUN_LIMIT = 100;
/** Room for the notes and code fences around a report's output. */
const FRAME_RESERVE = 1_000;

export type CommandExit = {
  readonly code: number | null;
  readonly signal: string | null;
};

export type CheckConclusion = "success" | "failure" | "timed_out";

function markersFor(sha: string): { begin: string; end: string } {
  return {
    begin: `[scarn-ci:${sha}:begin]`,
    end: `[scarn-ci:${sha}:end]`,
  };
}

function withoutMarkers(text: string, sha: string): string {
  const { begin, end } = markersFor(sha);
  return text
    .replaceAll(begin, "[marker removed]")
    .replaceAll(end, "[marker removed]");
}

/** The last `limit` characters of `text`, never starting inside a surrogate pair. */
export function keepEnd(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(-limit).replace(/^[\uDC00-\uDFFF]/, "");
}

/** The first lines of one output stream that look like failures. */
export class FailureLines {
  readonly lines: string[] = [];
  private partial = "";

  add(text: string): void {
    if (this.lines.length >= EARLIER_FAILURE_LINES) return;
    const [first = "", ...rest] = text.split("\n");
    this.partial = (this.partial + first).slice(0, 2 * FAILURE_LINE_LIMIT);
    for (const next of rest) {
      this.keepIfFailure(this.partial);
      this.partial = next.slice(0, 2 * FAILURE_LINE_LIMIT);
    }
  }

  private keepIfFailure(raw: string): void {
    const line = raw.replace(COLOR_CODES, "").trimEnd();
    if (this.lines.length < EARLIER_FAILURE_LINES && FAILURE_LINE.test(line)) {
      this.lines.push(line.slice(0, FAILURE_LINE_LIMIT));
    }
  }
}

function longestBacktickRun(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
}

/**
 * `text` in a code block its own backticks can't close. A run of over 100
 * backticks is shortened to 100, which bounds the fence's length.
 */
function codeBlock(text: string): string {
  const body = text.replace(/`{101,}/g, "`".repeat(BACKTICK_RUN_LIMIT));
  const fence = "`".repeat(Math.max(3, longestBacktickRun(body) + 1));
  return `${fence}\n${body}\n${fence}`;
}

function codeSpan(text: string): string {
  const line = text.trim().replace(/\s*\n\s*/g, " ");
  const fence = "`".repeat(longestBacktickRun(line) + 1);
  return fence.length === 1 ? `\`${line}\`` : `${fence} ${line} ${fence}`;
}

function describeExit(exit: CommandExit): string {
  return exit.signal === null
    ? `failed with exit code ${String(exit.code)}`
    : `was ended by signal ${exit.signal}`;
}

function outputHeading(cut: { lines: boolean; characters: boolean }): string {
  if (cut.characters) {
    return `The end of its output (cut to at most ${String(FAILURE_OUTPUT_LINES)} lines and ${String(FAILURE_REPORT_LIMIT)} characters):`;
  }
  return cut.lines
    ? `The last ${String(FAILURE_OUTPUT_LINES)} lines of its output (earlier lines cut):`
    : "Its output:";
}

/** The message a failed command throws: its report, between this commit's markers. */
export function commandFailureMessage(input: {
  readonly sha: string;
  readonly command: string;
  readonly exit: CommandExit;
  /** The end of the command's combined output. */
  readonly output: string;
  /** Whether `output` already lacks the start. */
  readonly outputCut: boolean;
  /** Lines from anywhere in the output that look like failures. */
  readonly failureLines: readonly string[];
}): string {
  const { begin, end } = markersFor(input.sha);
  const fullCommand = withoutMarkers(input.command, input.sha).trim();
  const command =
    fullCommand.length > COMMAND_LIMIT
      ? `${fullCommand.slice(0, COMMAND_LIMIT)}\n[rest of the command cut]`
      : fullCommand;

  const lines = withoutMarkers(input.output, input.sha)
    .replace(/\r?\n$/, "")
    .split("\n");
  const lastLines = lines.slice(-FAILURE_OUTPUT_LINES).join("\n");
  const quoted = lastLines.replace(COLOR_CODES, "");
  const earlierFailures = input.failureLines
    .map((line) => withoutMarkers(line, input.sha))
    .filter((line) => !quoted.includes(line))
    .slice(0, EARLIER_FAILURE_LINES);
  const failureSections =
    earlierFailures.length === 0
      ? []
      : [
          "Earlier lines that look like failures:",
          codeBlock(earlierFailures.join("\n")),
        ];
  const excerpt = keepEnd(
    lastLines,
    FAILURE_REPORT_LIMIT -
      FRAME_RESERVE -
      command.length -
      failureSections.join("\n\n").length,
  );
  const manyLines = lines.length > FAILURE_OUTPUT_LINES;
  const heading = outputHeading({
    lines: manyLines,
    characters:
      excerpt.length < lastLines.length || (input.outputCut && !manyLines),
  });

  const report = [
    `${REPORT_OPENING} ${describeExit(input.exit)}:`,
    codeBlock(command),
    ...failureSections,
    ...(excerpt.trim() === ""
      ? ["It printed nothing."]
      : [heading, codeBlock(excerpt)]),
  ].join("\n\n");
  return `${begin}\n${report}\n${end}`;
}

/** The success summary: the commands that passed, without their output. */
export function passedSummary(commands: readonly string[]): string {
  return [
    "These commands passed:",
    "",
    ...commands.map((command) => `- ${codeSpan(command)}`),
  ].join("\n");
}

function failureReport(message: string, sha: string): string | undefined {
  const { begin, end } = markersFor(sha);
  const start = message.indexOf(`${begin}\n${REPORT_OPENING} `);
  if (start === -1) return undefined;
  const from = start + begin.length;
  const to = message.indexOf(end, from);
  return to === -1 ? undefined : message.slice(from, to).trim();
}

function unmarkedMessage(message: string): string {
  const limit = CHECK_SUMMARY_LIMIT - FRAME_RESERVE;
  if (message.length <= limit) return codeBlock(message);
  return `The end of the error (its start was cut):\n\n${codeBlock(keepEnd(message, limit))}`;
}

/**
 * The check's summary, within GitHub's limit. A success's `message` is used as
 * is. A failure's is the raw error message: the failed command's report when it
 * holds one, else (a timeout, a missing commit, a crash) all of it, cut from
 * the start.
 */
export function checkSummary(input: {
  readonly conclusion: CheckConclusion;
  readonly message: string;
  readonly sha: string;
}): string {
  const summary =
    input.conclusion === "success"
      ? input.message
      : (failureReport(input.message, input.sha) ??
        unmarkedMessage(input.message));
  return keepEnd(summary, CHECK_SUMMARY_LIMIT);
}
