import { describe, expect, test } from "bun:test";
import {
  createRequestUsageScope,
  withRequestUsage,
  type RequestUsage,
} from "../../src/analytics/request-usage";

describe("request usage", () => {
  test("captures at once with no usage outside a scope", () => {
    const seen: RequestUsage[] = [];
    withRequestUsage((usage) => seen.push(usage));
    expect(seen).toEqual([{}]);
  });

  test("defers captures in a scope until the usage is reported", async () => {
    const scope = createRequestUsageScope();
    const seen: RequestUsage[] = [];
    await scope.run(async () => {
      await Promise.resolve();
      withRequestUsage((usage) => seen.push(usage));
    });
    expect(seen).toEqual([]);

    scope.report({ db_bytes: 120, db_queries: 2 });
    expect(seen).toEqual([{ db_bytes: 120, db_queries: 2 }]);
  });

  test("captures at once with no usage after the report", () => {
    const scope = createRequestUsageScope();
    const seen: RequestUsage[] = [];
    scope.report({ db_bytes: 1, db_queries: 1 });
    scope.run(() => {
      withRequestUsage((usage) => seen.push(usage));
    });
    expect(seen).toEqual([{}]);
  });

  test("keeps concurrent scopes apart", async () => {
    const first = createRequestUsageScope();
    const second = createRequestUsageScope();
    const seen: [string, RequestUsage][] = [];
    await Promise.all([
      first.run(async () => {
        await Promise.resolve();
        withRequestUsage((usage) => seen.push(["first", usage]));
      }),
      second.run(async () => {
        await Promise.resolve();
        withRequestUsage((usage) => seen.push(["second", usage]));
      }),
    ]);
    second.report({ db_bytes: 0, db_queries: 2 });
    first.report({ db_bytes: 0, db_queries: 1 });
    expect(seen).toEqual([
      ["second", { db_bytes: 0, db_queries: 2 }],
      ["first", { db_bytes: 0, db_queries: 1 }],
    ]);
  });
});
