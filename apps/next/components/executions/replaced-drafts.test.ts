import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { replacedDraftsFor } from "./replaced-drafts";
import type { StepDraftEntry } from "./step-drafts";

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
const LANE_A = id("a1");
const LANE_B = id("a2");
const NEW_LANE = id("a3");

const written = buildVisit({
  id: id("1"),
  nodeId: "review",
  laneId: LANE_A,
  status: "superseded",
  supersededInAttempt: 2,
  statusBeforeSuperseded: "succeeded",
});
const inLane = (suffix: string, laneId: typeof LANE_A) =>
  buildVisit({ id: id(suffix), nodeId: "review", laneId, attemptNumber: 2 });
const laneB = inLane("2", LANE_B);

const draft = (visitId: string, body = "Use the v2 API"): StepDraftEntry => ({
  visitId,
  kind: "steer",
  open: true,
  body,
  quote: null,
  sending: false,
  error: "",
  focus: false,
});

const runWith = (...visits: ReturnType<typeof buildVisit>[]) =>
  buildRunExecution({
    id: id("f"),
    attemptNumber: 2,
    attempts: [buildRunAttempt({ number: 1 }), buildRunAttempt({ number: 2 })],
    visits: [written, ...visits],
  });

describe("replacedDraftsFor", () => {
  test("offers a draft in its own lane only, while that lane has a new visit", () => {
    const laneA = inLane("3", LANE_A);
    const run = runWith(laneA, laneB);
    const entry = draft(written.id);
    expect(replacedDraftsFor(run, [entry], "review", laneA)).toEqual([
      { entry, attemptNumber: 1, otherLane: false },
    ]);
    expect(replacedDraftsFor(run, [entry], "review", laneB)).toEqual([]);
  });

  test("offers a draft whose lane is gone on the node's visits in new lanes", () => {
    const visit = inLane("4", NEW_LANE);
    const entry = draft(written.id);
    expect(replacedDraftsFor(runWith(visit), [entry], "review", visit)).toEqual(
      [{ entry, attemptNumber: 1, otherLane: true }],
    );
  });

  test("offers it on a node the new attempt hasn't reached", () => {
    const entry = draft(written.id);
    expect(replacedDraftsFor(runWith(), [entry], "review", null)).toHaveLength(
      1,
    );
  });

  test("leaves out a visit superseded within the attempt that still shows it", () => {
    const legacy = buildVisit({
      id: id("5"),
      nodeId: "review",
      status: "superseded",
      supersededInAttempt: null,
    });
    const current = buildVisit({ id: id("6"), nodeId: "review" });
    const visits = [legacy, current];
    const entry = draft(legacy.id);
    const oneAttempt = buildRunExecution({
      id: id("f"),
      attempts: [buildRunAttempt({ number: 1 })],
      visits,
    });
    expect(replacedDraftsFor(oneAttempt, [entry], "review", current)).toEqual(
      [],
    );
    expect(
      replacedDraftsFor(runWith(...visits), [entry], "review", current),
    ).toEqual([{ entry, attemptNumber: 1, otherLane: false }]);
  });

  test("leaves out a message that is still being sent", () => {
    const entry = { ...draft(written.id), sending: true };
    expect(replacedDraftsFor(runWith(), [entry], "review", null)).toEqual([]);
  });

  test("leaves out other nodes, blank text and drafts on current visits", () => {
    const run = runWith(laneB);
    expect(replacedDraftsFor(run, [draft(written.id)], "fix", null)).toEqual(
      [],
    );
    expect(
      replacedDraftsFor(
        run,
        [draft(written.id, "  "), draft(laneB.id)],
        "review",
        null,
      ),
    ).toEqual([]);
  });
});
