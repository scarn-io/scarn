/**
 * Collects one output stream (stdout or stderr) of a running code step: hands
 * each complete line to `onLine` as it arrives, and keeps the last
 * {@link OUTPUT_TAIL_LENGTH} characters for the failure message.
 *
 * A line is never split. Secrets are masked per line further on, so a split
 * could leave half a secret on each side of the cut, matching nothing. A line
 * over {@link MAX_OUTPUT_LINE_LENGTH} is replaced by a note instead, which
 * also bounds memory for output that has no newlines.
 *
 * The tail does get cut. When the cut lands inside one of `secretValues`, the
 * rest of that value is dropped from the start of the tail.
 */

/** Longest line passed on, in UTF-16 code units. */
export const MAX_OUTPUT_LINE_LENGTH = 1024 * 1024;

/** How much of each stream's end the failure message keeps, in UTF-16 code units. */
export const OUTPUT_TAIL_LENGTH = 64 * 1024;

export const OMITTED_LINE_NOTE = `[line over ${String(MAX_OUTPUT_LINE_LENGTH)} characters omitted]`;
export const OMITTED_OUTPUT_NOTE = "[earlier output omitted]";

export class CodeStepOutput {
  private readonly onLine: ((line: string) => void) | undefined;
  private readonly secretValues: readonly string[];
  private partialLine = "";
  private omittingLine = false;
  private recent = "";
  private recentIsCut = false;

  constructor(input: {
    onLine?: ((line: string) => void) | undefined;
    secretValues?: readonly string[] | undefined;
  }) {
    this.onLine = input.onLine;
    this.secretValues = input.secretValues ?? [];
  }

  write(text: string): void {
    this.keepRecent(text);
    const segments = text.split("\n");
    segments.forEach((segment, index) => {
      this.appendToLine(segment);
      if (index < segments.length - 1) this.endLine();
    });
  }

  /** Passes on a last line that has no newline. */
  end(): void {
    if (this.partialLine.length > 0) this.endLine();
  }

  tail(): string {
    if (!this.recentIsCut && this.recent.length <= OUTPUT_TAIL_LENGTH) {
      return this.recent;
    }
    const kept = dropCutValue(
      this.recent.slice(-OUTPUT_TAIL_LENGTH),
      this.secretValues,
    ).replace(/^[\uDC00-\uDFFF]/, "");
    return `${OMITTED_OUTPUT_NOTE}\n${kept}`;
  }

  private keepRecent(text: string): void {
    this.recent += text;
    if (this.recent.length > 2 * OUTPUT_TAIL_LENGTH) {
      this.recent = this.recent.slice(-OUTPUT_TAIL_LENGTH);
      this.recentIsCut = true;
    }
  }

  private appendToLine(segment: string): void {
    if (this.omittingLine) return;
    if (this.partialLine.length + segment.length > MAX_OUTPUT_LINE_LENGTH) {
      this.partialLine = "";
      this.omittingLine = true;
      this.emit(OMITTED_LINE_NOTE);
      return;
    }
    this.partialLine += segment;
  }

  private endLine(): void {
    if (!this.omittingLine) this.emit(this.partialLine.replace(/\r$/, ""));
    this.partialLine = "";
    this.omittingLine = false;
  }

  /** Live output is best-effort: a failing listener must not fail the step. */
  private emit(line: string): void {
    try {
      this.onLine?.(line);
    } catch {
      return;
    }
  }
}

/** Removes the longest end of any of `values` that `text` starts with. */
function dropCutValue(text: string, values: readonly string[]): string {
  const cutLengths = values.map((value) => {
    for (let start = 1; start < value.length; start += 1) {
      if (text.startsWith(value.slice(start))) return value.length - start;
    }
    return 0;
  });
  return text.slice(Math.max(0, ...cutLengths));
}
