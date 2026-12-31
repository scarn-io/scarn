import { describe, expect, test } from "bun:test";
import { describePreview, type OverrulePreview } from "./overrule-routes";

const preview = (overrides: Partial<OverrulePreview>): OverrulePreview => ({
  superseded: [],
  cancelledTasks: 0,
  lanesAdded: [],
  lanesRemoved: [],
  mergesRerun: [],
  started: [],
  reopensRun: false,
  missing: [],
  ...overrides,
});

describe("describePreview", () => {
  test("says the run reopens as a new attempt", () => {
    expect(
      describePreview(
        preview({ started: ["fix"], reopensRun: true }),
        () => "Fix",
      ),
    ).toBe("Starts Fix, reopens the run as a new attempt");
  });

  test("names the new attempt when there is nothing to run in it", () => {
    expect(
      describePreview(
        preview({ lanesRemoved: [{ route: { kind: "route", index: 1 } }] }),
        (nodeId) => nodeId,
      ),
    ).toBe("Cancels 1 lane, starts a new attempt");
  });
});
