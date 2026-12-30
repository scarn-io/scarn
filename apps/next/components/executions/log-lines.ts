/**
 * Pure helpers behind the Logs view's search, "Jump to error" and `#L{n}`
 * line links. Line numbers are 1-based and count the filtered lines.
 */

import type { LogLineContract } from "@scarn/api/frontend-contracts";

/** The search text as matched: trimmed and case-folded; `""` searches nothing. */
export function logSearchNeedle(query: string): string {
  return query.trim().toLowerCase();
}

/** The 1-based numbers of the lines whose text contains `needle`. */
export function findLogMatches(
  lines: readonly LogLineContract[],
  needle: string,
): number[] {
  if (!needle) return [];
  const matches: number[] = [];
  lines.forEach((line, index) => {
    if (line.content.toLowerCase().includes(needle)) matches.push(index + 1);
  });
  return matches;
}

/** The 1-based numbers of the lines with `level: "error"`. */
export function findErrorLines(lines: readonly LogLineContract[]): number[] {
  const errors: number[] = [];
  lines.forEach((line, index) => {
    if (line.level === "error") errors.push(index + 1);
  });
  return errors;
}

/** A row's element id, and its link's hash: `L42`. */
export const logLineId = (lineNumber: number) => `L${String(lineNumber)}`;

/** The line a `#L42` hash names, or `null`. */
export function parseLogLineHash(hash: string): number | null {
  const match = /^#L(\d+)$/.exec(hash);
  if (!match) return null;
  const line = Number(match[1]);
  return line > 0 ? line : null;
}

export function writeHash(hash: string) {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${search}${hash}`);
}

export function clearLineHash() {
  if (parseLogLineHash(window.location.hash) !== null) writeHash("");
}

/** A request to bring a line into view; a new `nonce` repeats it. */
export type LogScrollTarget = { line: number; nonce: number };

/**
 * Scrolls `scroller` so `row` sits in its middle, clear of anything sticky at
 * its top (the tab bar and the logs toolbar).
 */
export function centerRow(scroller: HTMLElement, row: HTMLElement) {
  const offset =
    row.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top +
    scroller.scrollTop;
  scroller.scrollTop = Math.max(
    0,
    offset - scroller.clientHeight / 2 + row.offsetHeight / 2,
  );
}
