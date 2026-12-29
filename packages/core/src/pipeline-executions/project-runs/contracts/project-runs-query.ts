import {
  type ProjectRunStatus,
  type ProjectRunType,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import {
  DEFAULT_RUNS_QUERY_SORT,
  runsQueryKeySpecOf,
  runsQuerySortValues,
  type RunsQueryBucket,
  type RunsQueryKeySpec,
  type RunsQuerySort,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-keys";

/**
 * The Runs tab's query language, in the style of GitHub Issues search:
 *
 *   is:in-progress pipeline:"Ship it" -by:@me updated:7d sort:created-asc login
 *
 * `key:a,b` ORs values, separate qualifiers AND, a leading `-` negates, and
 * bare words are free text. Parsing is pure and never throws: problems are
 * reported per token and bad tokens are left out of the filter. Values stay
 * unresolved (names, keys, ids, `@me`); the API resolves them.
 */

export * from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-keys";

export type RunsQueryToken = {
  start: number;
  end: number;
  raw: string;
  negated: boolean;
  /** `null` for free text. */
  key: string | null;
  values: string[];
  valid: boolean;
  problem?: string;
};

/** Splits `a,"b, c"` into `a` and `b, c`. */
export function splitRunsQueryValues(raw: string): string[] {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of raw) {
    if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      values.push(current);
      current = "";
    } else current += char;
  }
  values.push(current);
  return values.map((value) => value.trim()).filter(Boolean);
}

const sameValue = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function problemOf(
  spec: RunsQueryKeySpec | undefined,
  key: string,
  values: string[],
  negated: boolean,
): string | undefined {
  if (!spec) return `Unknown qualifier “${key}:”`;
  if (values.length === 0) return `“${key}:” needs a value`;
  if (!spec.multi && values.length > 1) return `“${key}:” takes one value`;
  if (negated && spec.key === "sort") return "“sort:” can't be negated";
  const bad = values.find((value) =>
    spec.validate
      ? !spec.validate(value)
      : spec.closed &&
        !spec.values.some((option) => sameValue(option.value, value)),
  );
  return bad === undefined
    ? undefined
    : `“${bad}” isn't a valid value for ${key}:`;
}

function classify(raw: string, start: number, end: number): RunsQueryToken {
  const negated = raw.length > 1 && raw.startsWith("-");
  const body = negated ? raw.slice(1) : raw;
  const match = /^([a-z-]+):(.*)$/i.exec(body);
  if (!match) {
    return {
      start,
      end,
      raw,
      negated,
      key: null,
      values: [body.replace(/"/g, "")],
      valid: true,
    };
  }
  const key = (match[1] ?? "").toLowerCase();
  const values = splitRunsQueryValues(match[2] ?? "");
  const token: RunsQueryToken = {
    start,
    end,
    raw,
    negated,
    key,
    values,
    valid: true,
  };
  const problem = problemOf(runsQueryKeySpecOf(key), key, values, negated);
  if (problem !== undefined) {
    token.valid = false;
    token.problem = problem;
  }
  return token;
}

/** Marks `node:` invalid unless the query names exactly one pipeline. */
function checkNodes(tokens: RunsQueryToken[]): RunsQueryToken[] {
  const pipelines = tokens
    .filter(
      (token) => token.valid && token.key === "pipeline" && !token.negated,
    )
    .flatMap((token) => token.values);
  if (pipelines.length === 1) return tokens;
  for (const token of tokens) {
    if (token.valid && token.key === "node") {
      token.valid = false;
      token.problem = "“node:” needs exactly one pipeline:";
    }
  }
  return tokens;
}

/** The query's tokens with their offsets; quoted runs keep their spaces. */
export function tokenizeRunsQuery(text: string): RunsQueryToken[] {
  const tokens: RunsQueryToken[] = [];
  let index = 0;
  while (index < text.length) {
    if (/\s/.test(text.charAt(index))) {
      index++;
      continue;
    }
    const start = index;
    let quoted = false;
    while (index < text.length && (quoted || !/\s/.test(text.charAt(index)))) {
      if (text.charAt(index) === '"') quoted = !quoted;
      index++;
    }
    tokens.push(classify(text.slice(start, index), start, index));
  }
  return checkNodes(tokens);
}

/** One qualifier's values: `include` ORs, `exclude` holds the negated ones. */
export type RunsQueryValues<T extends string = string> = {
  include: T[];
  exclude: T[];
};

/**
 * What a query selects, before any value is resolved. Repeated qualifiers
 * merge. `updated` / `created` keep their raw date values: every one must
 * hold (see `parseRunsDate`). `text` holds the bare words, all of which must
 * match.
 */
export type RunsQueryFilter = {
  is: RunsQueryValues<RunsQueryBucket>;
  status: RunsQueryValues<ProjectRunStatus>;
  kind: RunsQueryValues<ProjectRunType>;
  pipeline: RunsQueryValues;
  step: RunsQueryValues;
  by: RunsQueryValues;
  item: RunsQueryValues;
  node: RunsQueryValues;
  outcome: RunsQueryValues;
  schedule: RunsQueryValues;
  updated: RunsQueryValues;
  created: RunsQueryValues;
  no: RunsQueryValues<"item">;
  text: RunsQueryValues;
  sort: RunsQuerySort;
};

type ValueKey = Exclude<keyof RunsQueryFilter, "sort">;

const none = <T extends string>(): RunsQueryValues<T> => ({
  include: [],
  exclude: [],
});

const emptyFilter = (): RunsQueryFilter => ({
  is: none(),
  status: none(),
  kind: none(),
  pipeline: none(),
  step: none(),
  by: none(),
  item: none(),
  node: none(),
  outcome: none(),
  schedule: none(),
  updated: none(),
  created: none(),
  no: none(),
  text: none(),
  sort: DEFAULT_RUNS_QUERY_SORT,
});

const valueKeys: ReadonlySet<string> = new Set(
  Object.keys(emptyFilter()).filter((key) => key !== "sort"),
);

const isValueKey = (key: string): key is ValueKey => valueKeys.has(key);

const canonical = (spec: RunsQueryKeySpec | undefined, value: string) =>
  spec?.values.find(
    (option) => option.value.toLowerCase() === value.toLowerCase(),
  )?.value ?? value;

function addUnique(list: string[], values: readonly string[]): void {
  for (const value of values) {
    if (!list.some((item) => item.toLowerCase() === value.toLowerCase())) {
      list.push(value);
    }
  }
}

const isSort = (value: string): value is RunsQuerySort =>
  (runsQuerySortValues as readonly string[]).includes(value);

/** The filter a query selects, and why any of its tokens were ignored. */
export function parseRunsQuery(text: string): {
  filter: RunsQueryFilter;
  problems: string[];
} {
  const filter = emptyFilter();
  const problems: string[] = [];
  for (const token of tokenizeRunsQuery(text)) {
    if (!token.valid) {
      if (token.problem !== undefined) problems.push(token.problem);
      continue;
    }
    const spec = runsQueryKeySpecOf(token.key);
    const values = token.values
      .map((value) => canonical(spec, value))
      .filter(Boolean);
    if (token.key === "sort") {
      const sort = values[0];
      if (sort !== undefined && isSort(sort)) filter.sort = sort;
      continue;
    }
    const key = token.key ?? "text";
    if (!isValueKey(key)) continue;
    const target = filter[key] as RunsQueryValues;
    addUnique(token.negated ? target.exclude : target.include, values);
  }
  return { filter, problems };
}

/** The problems of every token in the query, in order. */
export const runsQueryProblems = (text: string): string[] =>
  parseRunsQuery(text).problems;
