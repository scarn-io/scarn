import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  hasLegacyRunsParams,
  parseRunsNav,
  runsHref,
  runsNavHref,
  runsQueryFromKey,
  runsQueryKey,
  runsQueryOf,
} from "./runs-params";

const pipelineId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa600");
const automationId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa601");
const itemId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa602");
const scheduleId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa603");

const params = (search: string) => new URLSearchParams(search);
const parse = (search: string) => parseRunsNav(params(search));
const queryOf = (search: string) => parse(search).q;

describe("parseRunsNav", () => {
  test("defaults to the in-progress query", () => {
    expect(parse("")).toEqual({ q: "is:in-progress" });
  });

  test("reads `q` as the query, verbatim", () => {
    expect(parse("q=%20is:finished%20by:@me%20login%20")).toEqual({
      q: "is:finished by:@me login",
    });
  });

  test("an empty `q` is every run", () => {
    expect(parse("q=")).toEqual({ q: "" });
  });

  test("a `q` on its own is a query, not legacy free text", () => {
    expect(queryOf("q=login")).toBe("login");
  });

  test("reads the page cursor", () => {
    expect(parse("q=is:finished&cursor=abc")).toEqual({
      q: "is:finished",
      cursor: "abc",
    });
    expect(parse("cursor=%20")).toEqual({ q: "is:in-progress" });
  });

  test("maps onto the API query", () => {
    expect(runsQueryOf(parse("q=is:finished"))).toEqual({
      query: "is:finished",
    });
    expect(runsQueryOf(parse("q=is:finished&cursor=abc"))).toEqual({
      query: "is:finished",
      before: "abc",
    });
  });
});

describe("legacy URLs", () => {
  test("are recognised by any of the old keys", () => {
    expect(hasLegacyRunsParams(params("q=login"))).toBe(false);
    for (const key of ["status", "whatRan", "by", "item", "schedule", "at"]) {
      expect(hasLegacyRunsParams(params(`${key}=x`))).toBe(true);
    }
  });

  test.each([
    ["status=needs-you", "is:needs-you"],
    ["status=in-progress", "is:in-progress"],
    ["status=finished", "is:finished"],
    ["status=open", "is:in-progress"],
    ["status=all", ""],
    ["status=ended", "status:ended"],
    ["status=running", "status:running"],
    ["status=nope", "is:in-progress"],
  ])("%s → %j", (search, query) => {
    expect(queryOf(search)).toBe(query);
  });

  test("a filter without a status keeps the default tab", () => {
    expect(queryOf("by=me")).toBe("is:in-progress by:@me");
  });

  test("`whatRan` becomes a pipeline id, or `kind:task`", () => {
    expect(queryOf(`status=finished&whatRan=${pipelineId}`)).toBe(
      `is:finished pipeline:${pipelineId}`,
    );
    expect(queryOf("status=all&whatRan=task")).toBe("kind:task");
    expect(queryOf("status=all&whatRan=chat")).toBe("kind:task");
    expect(queryOf("status=all&whatRan=bad")).toBe("");
  });

  test("`at` becomes `node:`, only with a pipeline", () => {
    expect(queryOf(`status=all&whatRan=${pipelineId}&at=review`)).toBe(
      `pipeline:${pipelineId} node:review`,
    );
    expect(queryOf("status=all&at=review")).toBe("");
  });

  test.each([
    ["by=me", "by:@me"],
    ["by=scheduled", "by:scheduled"],
    [`by=${automationId}`, `by:${automationId}`],
    ["by=someone", ""],
  ])("%s → %j", (search, query) => {
    expect(queryOf(`status=all&${search}`)).toBe(query);
  });

  test("`item` and `schedule` keep their id or key", () => {
    expect(queryOf(`status=all&item=${itemId}`)).toBe(`item:${itemId}`);
    expect(queryOf("status=all&item=GH-12")).toBe("item:GH-12");
    expect(queryOf(`status=all&schedule=${scheduleId}`)).toBe(
      `schedule:${scheduleId}`,
    );
  });

  test("`q` alongside them is free text after the qualifiers", () => {
    expect(queryOf("status=finished&q=login")).toBe("is:finished login");
    expect(queryOf("by=me&q=fix%20login")).toBe(
      'is:in-progress by:@me "fix login"',
    );
    expect(queryOf("status=all&q=a:b")).toBe('"a:b"');
  });

  test("every key at once", () => {
    expect(
      queryOf(
        `status=ended&whatRan=${pipelineId}&by=${automationId}&item=${itemId}&schedule=${scheduleId}&at=review&q=login`,
      ),
    ).toBe(
      `status:ended pipeline:${pipelineId} node:review by:${automationId} item:${itemId} schedule:${scheduleId} login`,
    );
  });
});

describe("runsNavHref and runsHref", () => {
  test("leaves the default query out of the URL", () => {
    expect(runsNavHref("/a/b/runs", { q: "is:in-progress" })).toBe("/a/b/runs");
    expect(runsHref("a", "b")).toBe("/a/b/runs");
  });

  test("keeps an empty query, which is every run", () => {
    expect(runsNavHref("/a/b/runs", { q: "" })).toBe("/a/b/runs?q=");
  });

  test("keeps qualifiers readable and round-trips", () => {
    const href = runsHref("a", "b", 'is:finished by:@me pipeline:"Ship it",x');
    expect(href).toBe(
      "/a/b/runs?q=is:finished+by:@me+pipeline:%22Ship+it%22,x",
    );
    expect(parse(href.split("?")[1] ?? "")).toEqual({
      q: 'is:finished by:@me pipeline:"Ship it",x',
    });
  });

  test("adds the cursor", () => {
    expect(runsNavHref("/a/b/runs", { q: "is:finished", cursor: "c/1" })).toBe(
      "/a/b/runs?q=is:finished&cursor=c%2F1",
    );
  });
});

describe("runsQueryKey", () => {
  test("is order-independent and round-trips", () => {
    const a = runsQueryKey({ query: "x", before: "c" });
    const b = runsQueryKey({ before: "c", query: "x" });
    expect(a).toBe(b);
    expect(runsQueryFromKey(a)).toEqual({ query: "x", before: "c" });
  });
});
