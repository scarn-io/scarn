import { describe, expect, test } from "bun:test";
import {
  buildAttemptHref,
  buildRailHref,
  buildSelectionHref,
  buildStepPageHref,
  parseAttemptLink,
  pinAttempt,
} from "./execution-detail-params";

describe("parseAttemptLink", () => {
  const parse = (query: string) => parseAttemptLink(new URLSearchParams(query));

  test("reads the attempt, step and visit", () => {
    expect(parse("attempt=1&step=review&visit=v1")).toEqual({
      attempt: 1,
      nodeId: "review",
      visitId: "v1",
    });
  });

  test("an absent or invalid ?attempt= names none", () => {
    for (const query of ["", "attempt=", "attempt=0", "attempt=1.5"]) {
      expect(parse(query)).toEqual({
        attempt: null,
        nodeId: null,
        visitId: null,
      });
    }
  });

  test("reads an old link's ?details=<visitId> as its visit", () => {
    expect(parse("details=v2")).toEqual({
      attempt: null,
      nodeId: null,
      visitId: "v2",
    });
    expect(parse("details=run").visitId).toBeNull();
  });
});

describe("pinAttempt", () => {
  const pin = (query: string, attempt: number | null) =>
    pinAttempt(new URLSearchParams(query), attempt).toString();

  test("writes the shown attempt, and the latest as absent", () => {
    expect(pin("step=review&visit=v1", 1)).toBe(
      "step=review&visit=v1&attempt=1",
    );
    expect(pin("attempt=9&step=review", null)).toBe("step=review");
  });
});

describe("?attempt= on other changes", () => {
  const params = new URLSearchParams("attempt=1&step=build&view=logs");

  test("survives selecting a step, changing tab and changing the rail", () => {
    expect(
      buildSelectionHref("/runs/1", params, {
        kind: "step",
        nodeId: "test",
        visitId: null,
      }),
    ).toBe("/runs/1?attempt=1&step=test");
    expect(buildStepPageHref("/runs/1", params, { view: "io" })).toBe(
      "/runs/1?attempt=1&step=build&view=io",
    );
    expect(buildRailHref("/runs/1", params, "graph")).toBe(
      "/runs/1?attempt=1&step=build&view=logs&rail=graph",
    );
  });
});

describe("buildAttemptHref", () => {
  test("opens the attempt on the selection, keeping the tab and the drawer", () => {
    expect(
      buildAttemptHref(
        "/runs/1",
        new URLSearchParams(
          "step=build&visit=v2&view=logs&filter=worker&run=2&details=run&rail=graph",
        ),
        1,
        { kind: "step", nodeId: "build", visitId: "v1" },
      ),
    ).toBe(
      "/runs/1?step=build&visit=v1&view=logs&filter=worker&details=run&rail=graph&attempt=1",
    );
  });

  test("the latest attempt and a default visit are written as absent", () => {
    expect(
      buildAttemptHref(
        "/runs/1",
        new URLSearchParams("attempt=1&step=build&visit=v1"),
        null,
        { kind: "step", nodeId: "build", visitId: null },
      ),
    ).toBe("/runs/1?step=build");
  });

  test("an attempt with nothing to select drops the step", () => {
    expect(
      buildAttemptHref(
        "/runs/1",
        new URLSearchParams("attempt=1&step=build&visit=v1"),
        null,
        { kind: "overview" },
      ),
    ).toBe("/runs/1");
  });

  test("doesn't carry an old link's visit over", () => {
    expect(
      buildAttemptHref(
        "/runs/1",
        new URLSearchParams("step=build&details=v2"),
        1,
        { kind: "step", nodeId: "build", visitId: null },
      ),
    ).toBe("/runs/1?step=build&view=io&attempt=1");
  });
});
