/**
 * "Download logs" (decision 6): a run's loaded log lines as a `.log` text
 * file, built in the browser. Log reads are billed, so it never fetches the
 * archive again: it saves the lines the page already has, every stream, and
 * for a run still going says in the first line that it holds only what has
 * arrived so far.
 */

import type { LogLineContract } from "@scarn/api/frontend-contracts";

/** `<step>-run<N>.log`, the step's name slugified. */
export function logFileName(stepName: string, runNumber: number): string {
  const slug = stepName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "step"}-run${String(runNumber)}.log`;
}

/**
 * One line per log line: timestamp, stream, level, text, tab-separated,
 * under a header naming the step and run.
 */
export function formatLogFile({
  stepName,
  runNumber,
  lines,
  complete,
  now = new Date(),
}: {
  stepName: string;
  runNumber: number;
  lines: readonly LogLineContract[];
  /** False while the run is still going (or its feed hasn't finished). */
  complete: boolean;
  now?: Date;
}): string {
  const count = `${String(lines.length)} ${lines.length === 1 ? "line" : "lines"}`;
  const header = complete
    ? `# ${stepName}, run ${String(runNumber)}: ${count}`
    : `# ${stepName}, run ${String(runNumber)}: still running, ${count} received by ${now.toISOString()}`;
  const body = lines.map(
    (line) => `${line.ts}\t${line.stream}\t${line.level}\t${line.content}`,
  );
  return `${[header, ...body].join("\n")}\n`;
}

/** Saves `text` as `fileName` through a `Blob` and a temporary link. */
export function saveTextFile(fileName: string, text: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

export function downloadRunLogs(input: {
  stepName: string;
  runNumber: number;
  lines: readonly LogLineContract[];
  complete: boolean;
}): void {
  saveTextFile(
    logFileName(input.stepName, input.runNumber),
    formatLogFile(input),
  );
}
