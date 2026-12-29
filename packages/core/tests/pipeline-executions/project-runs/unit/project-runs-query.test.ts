import { describe, expect, test } from "bun:test";
import {
  quoteValue,
  removeToken,
  suggestRunsQuery,
  toggleValue,
  valuesOf,
  withValues,
} from "@/pipeline-executions/project-runs/contracts/project-runs-query-edit";
import {
  DEFAULT_RUNS_QUERY,
  parseRunsDate,
  parseRunsQuery,
  RUNS_QUERY_KEYS,
  runsQueryKeyValues,
  tokenizeRunsQuery,
} from "@/pipeline-executions/project-runs/contracts/project-runs-query";

const NOW = Date.parse("2026-12-28T15:30:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (iso: string) => Date.parse(iso);

describe("tokenizeRunsQuery", () => {
  test("keeps quoted spaces and offsets", () => {
    const text = 'is:in-progress pipeline:"Ship it" login';
    const tokens = tokenizeRunsQuery(text);
    expect(tokens.map((t) => t.raw)).toEqual([
      "is:in-progress",
      'pipeline:"Ship it"',
      "login",
    ]);
    for (const token of tokens) {
      expect(text.slice(token.start, token.end)).toBe(token.raw);
    }
    expect(tokens[1]?.values).toEqual(["Ship it"]);
    expect(tokens[2]).toMatchObject({ key: null, values: ["login"] });
  });

  test("splits commas outside quotes", () => {
    const [token] = tokenizeRunsQuery('pipeline:A,"B, C",D');
    expect(token?.values).toEqual(["A", "B, C", "D"]);
  });

  test("a leading dash negates", () => {
    const [qualifier, word] = tokenizeRunsQuery("-by:@me -flaky");
    expect(qualifier).toMatchObject({ key: "by", negated: true, valid: true });
    expect(word).toMatchObject({ key: null, negated: true, values: ["flaky"] });
    expect(tokenizeRunsQuery("-")[0]).toMatchObject({ negated: false });
  });

  test("flags unknown keys, missing and bad values", () => {
    const [unknown, empty, bad, many, sort] = tokenizeRunsQuery(
      "colour:red is: status:lost sort:created-asc,updated-asc -sort:created-asc",
    );
    expect(unknown).toMatchObject({ valid: false });
    expect(unknown?.problem).toContain("colour:");
    expect(empty?.problem).toContain("needs a value");
    expect(bad?.problem).toContain("lost");
    expect(many?.problem).toContain("one value");
    expect(sort?.problem).toContain("negated");
  });

  test("closed values ignore case", () => {
    expect(tokenizeRunsQuery("is:Finished")[0]?.valid).toBe(true);
  });

  test("node: needs exactly one pipeline:", () => {
    expect(tokenizeRunsQuery("node:review")[0]?.valid).toBe(false);
    expect(tokenizeRunsQuery("node:review pipeline:A,B")[0]?.valid).toBe(false);
    expect(tokenizeRunsQuery("node:review pipeline:A")[0]?.valid).toBe(true);
  });

  test("an unclosed quote runs to the end", () => {
    const tokens = tokenizeRunsQuery('pipeline:"Ship it now');
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.values).toEqual(["Ship it now"]);
  });
});

describe("parseRunsQuery", () => {
  test("splits includes and excludes per qualifier", () => {
    const { filter, problems } = parseRunsQuery(
      'is:in-progress pipeline:"Ship it",Deploy -by:@me item:ENG-1 login "two words"',
    );
    expect(problems).toEqual([]);
    expect(filter.is).toEqual({ include: ["in-progress"], exclude: [] });
    expect(filter.pipeline.include).toEqual(["Ship it", "Deploy"]);
    expect(filter.by).toEqual({ include: [], exclude: ["@me"] });
    expect(filter.item.include).toEqual(["ENG-1"]);
    expect(filter.text.include).toEqual(["login", "two words"]);
    expect(filter.sort).toBe("updated-desc");
  });

  test("merges duplicate qualifiers without repeats", () => {
    const { filter } = parseRunsQuery(
      "status:failed status:ended,FAILED -kind:task",
    );
    expect(filter.status.include).toEqual(["failed", "ended"]);
    expect(filter.kind.exclude).toEqual(["task"]);
  });

  test("canonicalises closed values and keeps open ones as typed", () => {
    const { filter } = parseRunsQuery("is:NEEDS-YOU pipeline:019a-id no:item");
    expect(filter.is.include).toEqual(["needs-you"]);
    expect(filter.pipeline.include).toEqual(["019a-id"]);
    expect(filter.no.include).toEqual(["item"]);
  });

  test("drops invalid tokens and reports them", () => {
    const { filter, problems } = parseRunsQuery(
      "is:soon foo:bar updated:yesterday ok",
    );
    expect(filter.is.include).toEqual([]);
    expect(filter.updated.include).toEqual([]);
    expect(filter.text.include).toEqual(["ok"]);
    expect(problems).toHaveLength(3);
  });

  test("the last sort wins; dates stay raw", () => {
    const { filter } = parseRunsQuery(
      "sort:created-asc sort:updated-asc updated:7d created:>2026-12-01 schedule:s1",
    );
    expect(filter.sort).toBe("updated-asc");
    expect(filter.updated.include).toEqual(["7d"]);
    expect(filter.created.include).toEqual([">2026-12-01"]);
    expect(filter.schedule.include).toEqual(["s1"]);
  });

  test("the default view parses", () => {
    expect(parseRunsQuery(DEFAULT_RUNS_QUERY).filter.is.include).toEqual([
      "in-progress",
    ]);
  });

  test("never throws", () => {
    const inputs = [
      "",
      "   ",
      '"',
      '""',
      ":",
      "-",
      "--",
      "-:",
      ":::",
      'is:"',
      "pipeline:,,,",
      "updated:>",
      "created:<=",
      "updated:9999999999999999999d",
      "created:2026-02-30",
      "\u0000\n\t",
      "by:@me,".repeat(200),
    ];
    for (const input of inputs) {
      expect(() => parseRunsQuery(input)).not.toThrow();
    }
  });

  test("every key has a spec", () => {
    expect(RUNS_QUERY_KEYS.map((spec) => spec.key)).toEqual([
      ...runsQueryKeyValues,
    ]);
  });
});

describe("parseRunsDate", () => {
  test("today starts at UTC midnight", () => {
    expect(parseRunsDate("today", NOW)).toEqual({
      from: at("2026-12-28T00:00:00Z"),
      until: null,
    });
  });

  test("relative hours, days and weeks", () => {
    expect(parseRunsDate("24h", NOW)).toEqual({ from: NOW - DAY, until: null });
    expect(parseRunsDate("7d", NOW)).toEqual({
      from: NOW - 7 * DAY,
      until: null,
    });
    expect(parseRunsDate("2w", NOW)).toEqual({
      from: NOW - 14 * DAY,
      until: null,
    });
    expect(parseRunsDate("<3h", NOW)).toEqual({
      from: null,
      until: NOW - 3 * HOUR,
    });
  });

  test("a plain date is that UTC day", () => {
    expect(parseRunsDate("2026-12-20", NOW)).toEqual({
      from: at("2026-12-20T00:00:00Z"),
      until: at("2026-12-21T00:00:00Z"),
    });
  });

  test("comparisons around a date", () => {
    const day = at("2026-12-20T00:00:00Z");
    expect(parseRunsDate(">2026-12-20", NOW)).toEqual({
      from: day + DAY,
      until: null,
    });
    expect(parseRunsDate(">=2026-12-20", NOW)).toEqual({
      from: day,
      until: null,
    });
    expect(parseRunsDate("<2026-12-20", NOW)).toEqual({
      from: null,
      until: day,
    });
    expect(parseRunsDate("<=2026-12-20", NOW)).toEqual({
      from: null,
      until: day + DAY,
    });
  });

  test("rejects anything else", () => {
    for (const value of [
      "",
      "yesterday",
      "7m",
      "2026-13-01",
      "2026-02-30",
      ">",
      "12/20/2026",
    ]) {
      expect(parseRunsDate(value, NOW)).toBeNull();
    }
  });
});

describe("editing", () => {
  test("quoteValue quotes spaces, commas and quotes", () => {
    expect(quoteValue("Deploy")).toBe("Deploy");
    expect(quoteValue("Ship it")).toBe('"Ship it"');
    expect(quoteValue('a,"b"')).toBe('"a,b"');
  });

  test("valuesOf reads positive qualifiers only", () => {
    expect(valuesOf("pipeline:A -pipeline:B pipeline:C", "pipeline")).toEqual([
      "A",
      "C",
    ]);
  });

  test("withValues replaces in place and leaves the rest byte-for-byte", () => {
    const text = 'login  is:finished   -by:@me  "two words"';
    expect(withValues(text, "is", ["needs-you", "in-progress"])).toBe(
      'login  is:needs-you,in-progress   -by:@me  "two words"',
    );
  });

  test("withValues appends, merges duplicates, and removes", () => {
    expect(withValues("login", "pipeline", ["Ship it"])).toBe(
      'login pipeline:"Ship it"',
    );
    expect(withValues("", "is", ["finished"])).toBe("is:finished");
    expect(withValues("is:a  x  is:b y", "is", ["finished"])).toBe(
      "is:finished  x y",
    );
    expect(withValues("x  is:finished  y", "is", [])).toBe("x  y");
    expect(withValues("is:finished y", "is", [])).toBe("y");
  });

  test("toggleValue round-trips", () => {
    const text = "  login   kind:pipeline  -by:@me ";
    const added = toggleValue(text, "kind", "task");
    expect(added).toBe("  login   kind:pipeline,task  -by:@me ");
    expect(toggleValue(added, "kind", "TASK")).toBe(text);
  });

  test("toggleValue swaps a single-value key", () => {
    expect(toggleValue("x sort:created-asc", "sort", "updated-asc")).toBe(
      "x sort:updated-asc",
    );
    expect(toggleValue("x sort:created-asc", "sort", "created-asc")).toBe("x");
  });

  test("removeToken drops one token", () => {
    const text = "a  -by:@me  b";
    const start = tokenizeRunsQuery(text)[1]?.start ?? -1;
    expect(removeToken(text, start)).toBe("a  b");
    expect(removeToken(text, 99)).toBe(text);
  });
});

describe("suggestRunsQuery", () => {
  const vocabulary = {
    pipelines: ["Ship it", "Deploy"],
    people: ["ada"],
    automations: [{ value: "Nightly", hint: "cron" }],
  };

  test("lists qualifiers on an empty query", () => {
    const { heading, items } = suggestRunsQuery("", 0, vocabulary);
    expect(heading).toBe("Narrow your search");
    expect(items).toHaveLength(RUNS_QUERY_KEYS.length);
  });

  test("completes a qualifier name mid-query", () => {
    const text = "is:finished pi login";
    const { items } = suggestRunsQuery(text, 14, vocabulary);
    expect(items.map((i) => i.label)).toEqual(["pipeline:"]);
    expect(items[0]).toMatchObject({
      next: "is:finished pipeline:login",
      caret: 21,
      keepOpen: true,
    });
  });

  test("keeps the negation on qualifier names", () => {
    const { items } = suggestRunsQuery("-b", 2, vocabulary);
    expect(items[0]?.label).toBe("-by:");
  });

  test("completes values from the vocabulary, quoting as needed", () => {
    const text = "is:finished pipeline:sh login";
    const { heading, items } = suggestRunsQuery(text, 23, vocabulary);
    expect(heading).toBe("pipeline:");
    expect(items.map((i) => i.label)).toEqual(["Ship it"]);
    expect(items[0]).toMatchObject({
      next: 'is:finished pipeline:"Ship it" login',
      caret: 31,
      keepOpen: false,
    });
  });

  test("completes after a comma and skips chosen values", () => {
    const text = "by:@me,";
    const { items } = suggestRunsQuery(text, text.length, vocabulary);
    expect(items.map((i) => i.label)).toEqual(["scheduled", "ada", "Nightly"]);
    expect(items.map((i) => i.hint)).toEqual(["A schedule", "person", "cron"]);
    expect(items[1]?.next).toBe("by:@me,ada ");
  });

  test("offers nothing for an unknown qualifier", () => {
    expect(suggestRunsQuery("colour:", 7, vocabulary).items).toEqual([]);
  });

  test("offers fixed values without a vocabulary", () => {
    const { items } = suggestRunsQuery("status:fa", 9);
    expect(items.map((i) => i.label)).toEqual(["failed"]);
  });
});
