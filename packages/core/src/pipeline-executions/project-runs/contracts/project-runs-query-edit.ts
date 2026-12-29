import {
  RUNS_QUERY_KEYS,
  runsQueryKeySpecOf,
  splitRunsQueryValues,
  tokenizeRunsQuery,
  type RunsQueryKeySpec,
  type RunsQueryOption,
  type RunsQueryVocabulary,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query";

/**
 * Editing a Runs query: reading, setting and toggling a qualifier's values
 * (for facet menus) and completing the token under the caret (for the search
 * box). Edits touch only the tokens they change; the rest of the query keeps
 * its exact text.
 */

const lower = (value: string) => value.toLowerCase();

/** `value`, quoted when it holds a space, comma or quote (inner quotes dropped). */
export const quoteValue = (value: string): string =>
  /[\s,"]/.test(value) ? `"${value.replace(/"/g, "")}"` : value;

/** The values of every positive `key:` qualifier, in order. */
export function valuesOf(text: string, key: string): string[] {
  return tokenizeRunsQuery(text)
    .filter((token) => token.key === key && !token.negated)
    .flatMap((token) => token.values);
}

function removeRange(text: string, start: number, end: number): string {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (before.trim().length === 0) return before + after.replace(/^\s+/, "");
  return before.replace(/\s+$/, "") + after;
}

/** Drops the token that starts at `start`, with the whitespace before it. */
export function removeToken(text: string, start: number): string {
  const token = tokenizeRunsQuery(text).find((t) => t.start === start);
  return token ? removeRange(text, token.start, token.end) : text;
}

/**
 * Replaces every positive `key:` qualifier with one holding `values`, at the
 * first one's place (or appended). Empty `values` removes them.
 */
export function withValues(
  text: string,
  key: string,
  values: readonly string[],
): string {
  const targets = tokenizeRunsQuery(text).filter(
    (token) => token.key === key && !token.negated,
  );
  const insert =
    values.length > 0 ? `${key}:${values.map(quoteValue).join(",")}` : "";
  const [first, ...rest] = targets;
  let out = text;
  for (const token of [...rest].reverse()) {
    out = removeRange(out, token.start, token.end);
  }
  if (first) {
    return insert
      ? out.slice(0, first.start) + insert + out.slice(first.end)
      : removeRange(out, first.start, first.end);
  }
  if (!insert) return out;
  const trimmed = out.replace(/\s+$/, "");
  return trimmed ? `${trimmed} ${insert}` : insert;
}

/** Adds or removes one value; a single-value key swaps it instead. */
export function toggleValue(text: string, key: string, value: string): string {
  const multi = runsQueryKeySpecOf(key)?.multi ?? true;
  const current = valuesOf(text, key);
  const present = current.some((v) => lower(v) === lower(value));
  if (!multi) return withValues(text, key, present ? [] : [value]);
  return withValues(
    text,
    key,
    present
      ? current.filter((v) => lower(v) !== lower(value))
      : [...current, value],
  );
}

export type RunsQuerySuggestion = {
  label: string;
  hint?: string | undefined;
  kind: "key" | "value";
  /** The query after choosing this suggestion. */
  next: string;
  /** Where the caret goes in `next`. */
  caret: number;
  /** True when the caret stays in the token (a qualifier waiting for a value). */
  keepOpen: boolean;
};

const MAX_VALUE_SUGGESTIONS = 12;

/** A key's fixed values followed by the vocabulary that completes it. */
export function runsQueryOptionsOf(
  spec: RunsQueryKeySpec,
  vocabulary: RunsQueryVocabulary = {},
): RunsQueryOption[] {
  const options = [...spec.values];
  for (const source of spec.vocabulary ?? []) {
    for (const entry of vocabulary[source.from] ?? []) {
      const option: RunsQueryOption =
        typeof entry === "string" ? { value: entry } : { ...entry };
      if (option.hint === undefined && source.hint !== undefined) {
        option.hint = source.hint;
      }
      if (option.value && !options.some((o) => o.value === option.value)) {
        options.push(option);
      }
    }
  }
  return options;
}

/** Completions for the token under `caret`: qualifier names, then values. */
export function suggestRunsQuery(
  text: string,
  caret: number,
  vocabulary: RunsQueryVocabulary = {},
): { heading: string; items: RunsQuerySuggestion[] } {
  const token = tokenizeRunsQuery(text).find(
    (t) => t.start <= caret && caret <= t.end,
  );
  const start = token?.start ?? caret;
  const end = token?.end ?? caret;
  const raw = text.slice(start, caret);
  const negated = raw.startsWith("-");
  const body = negated ? raw.slice(1) : raw;
  const prefix = negated ? "-" : "";

  const replace = (replacement: string, keepOpen: boolean) => {
    const before = text.slice(0, start);
    const after = text.slice(end).replace(/^\s*/, "");
    const glue = keepOpen ? "" : " ";
    return {
      next: before + replacement + glue + after,
      caret: (before + replacement + glue).length,
      keepOpen,
    };
  };

  const colon = body.indexOf(":");
  if (colon < 0) {
    const typed = lower(body);
    return {
      heading: typed ? "Qualifiers" : "Narrow your search",
      items: RUNS_QUERY_KEYS.filter((spec) => spec.key.startsWith(typed)).map(
        (spec) => ({
          label: `${prefix}${spec.key}:`,
          hint: spec.hint,
          kind: "key" as const,
          ...replace(`${prefix}${spec.key}:`, true),
        }),
      ),
    };
  }

  const key = lower(body.slice(0, colon));
  const spec = runsQueryKeySpecOf(key);
  if (!spec) return { heading: "", items: [] };
  const valuePart = body.slice(colon + 1);
  let lastComma = -1;
  let quoted = false;
  Array.from(valuePart).forEach((char, index) => {
    if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) lastComma = index;
  });
  const previous = spec.multi ? valuePart.slice(0, lastComma + 1) : "";
  const chosen = splitRunsQueryValues(previous).map(lower);
  const partial = lower(valuePart.slice(lastComma + 1).replace(/"/g, ""));
  return {
    heading: `${prefix}${key}:`,
    items: runsQueryOptionsOf(spec, vocabulary)
      .filter(
        (option) =>
          lower(option.value).includes(partial) &&
          !chosen.includes(lower(option.value)),
      )
      .slice(0, MAX_VALUE_SUGGESTIONS)
      .map((option) => ({
        label: option.value,
        hint: option.hint,
        kind: "value" as const,
        ...replace(
          `${prefix}${key}:${previous}${quoteValue(option.value)}`,
          false,
        ),
      })),
  };
}
