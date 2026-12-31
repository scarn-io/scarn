import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import { buildExecutionStepItems } from "./execution-step-items";
import {
  buildLane,
  buildRunExecution,
  buildRunVersion,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";
import { VisitTimeline } from "./visit-timeline";
import {
  buildVisitTimeline,
  type VisitTimelineEntry,
} from "./visit-timeline-entries";
import { installDom } from "@/tests/support/install-dom";

const EXECUTION_ID = "019e0000-0000-7000-8000-000000000801";
const REVIEW_OLD_ID = "019e0000-0000-7000-8000-000000000901";
const REVIEW_ID = "019e0000-0000-7000-8000-000000000902";
const APPROVE_ID = "019e0000-0000-7000-8000-000000000903";
const DONE_ID = "019e0000-0000-7000-8000-000000000904";
const REVIEW_PASS_TWO_ID = "019e0000-0000-7000-8000-000000000905";
const REVIEW_PASS_THREE_ID = "019e0000-0000-7000-8000-000000000906";
const LANE_ONE_VISIT_ID = "019e0000-0000-7000-8000-000000000911";
const LANE_TWO_VISIT_ID = "019e0000-0000-7000-8000-000000000912";
const LANE_THREE_VISIT_ID = "019e0000-0000-7000-8000-000000000913";
const LANE_GROUP_ID = "019e0000-0000-7000-8000-000000000920";
const LANE_ONE_ID = "019e0000-0000-7000-8000-000000000921";
const LANE_TWO_ID = "019e0000-0000-7000-8000-000000000922";
const LANE_THREE_ID = "019e0000-0000-7000-8000-000000000923";
const TASK_ID = "019e0000-0000-7000-8000-000000000931";
const VIEWER_ID = "019e0000-0000-7000-8000-000000000941";

const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;

const timelineFor = (
  visits: NodeVisitContract[],
  overrides: Partial<Parameters<typeof buildRunExecution>[0]> = {},
) => {
  const execution = buildRunExecution({
    id: EXECUTION_ID,
    visits,
    ...overrides,
  });
  const steps = buildExecutionStepItems({
    execution,
    version: buildRunVersion(),
  });
  return buildVisitTimeline(execution, steps, VIEWER_ID);
};

const rowButtons = (view: ReturnType<typeof render>) =>
  within(view.getByRole("list", { name: "Steps" }))
    .getAllByRole("button")
    .filter((button) => !button.hasAttribute("aria-expanded"));

const rowTexts = (view: ReturnType<typeof render>) =>
  rowButtons(view).map((row) => row.textContent);

const expectRowsToName = (
  rows: readonly HTMLElement[],
  labels: readonly string[],
) => {
  expect(rows).toHaveLength(labels.length);
  rows.forEach((row, index) => {
    expect(row.textContent).toContain(labels[index] ?? "");
  });
};

const laneVisit = (
  id: string,
  laneId: string,
  createdAt: string,
  overrides: Partial<Parameters<typeof buildVisit>[0]> = {},
) =>
  buildVisit({
    id,
    nodeId: "review",
    laneId: laneId as NodeVisitContract["laneId"],
    createdAt,
    ...overrides,
  });

const threeLanes = [
  buildLane({ id: LANE_ONE_ID, laneGroupId: LANE_GROUP_ID, index: 0 }),
  buildLane({ id: LANE_TWO_ID, laneGroupId: LANE_GROUP_ID, index: 1 }),
  buildLane({ id: LANE_THREE_ID, laneGroupId: LANE_GROUP_ID, index: 2 }),
];

describe("VisitTimeline", () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    cleanup();
  });

  test("marks the steps an attempt carried from an earlier one", () => {
    const entries = timelineFor([
      buildVisit({ id: REVIEW_ID, nodeId: "review", createdAt: at(10) }),
      buildVisit({ id: DONE_ID, nodeId: "done", createdAt: at(30) }),
    ]);
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={null}
        carried={new Map([[REVIEW_ID, 1]])}
        onSelect={() => {}}
      />,
    );

    const rows = rowTexts(view);
    expect(rows[0]).toContain("from attempt #1");
    expect(rows[1]).not.toContain("from attempt");
  });

  test("marks only the carried lanes of a step that partly ran again", () => {
    const entries = timelineFor(
      [
        laneVisit(LANE_ONE_VISIT_ID, LANE_ONE_ID, at(10)),
        laneVisit(LANE_TWO_VISIT_ID, LANE_TWO_ID, at(11)),
      ],
      { lanes: threeLanes },
    );
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={LANE_ONE_VISIT_ID}
        carried={new Map([[LANE_ONE_VISIT_ID, 1]])}
        onSelect={() => {}}
      />,
    );

    const rows = rowTexts(view);
    expect(rows).toHaveLength(3);
    expect(rows[0]).not.toContain("from attempt");
    expect(rows[1]).toContain("from attempt #1");
    expect(rows[2]).not.toContain("from attempt");
  });

  test("lists one row per step in the order the run reached it, with its state note", () => {
    const entries = timelineFor([
      buildVisit({
        id: DONE_ID,
        nodeId: "done",
        nodeKind: "succeed",
        createdAt: at(30),
      }),
      buildVisit({
        id: APPROVE_ID,
        nodeId: "approve",
        nodeKind: "wait",
        waitFor: "decision",
        result: { action: "approve", body: null },
        resolvedByUserId: VIEWER_ID as NodeVisitContract["resolvedByUserId"],
        createdAt: at(20),
      }),
      buildVisit({
        id: REVIEW_ID,
        nodeId: "review",
        tasks: [buildVisitTask({ taskId: TASK_ID })],
        createdAt: at(10),
      }),
    ]);
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={null}
        onSelect={() => {}}
      />,
    );

    expect(view.getByText("3 steps, oldest first")).toBeTruthy();
    const rows = rowTexts(view);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Review");
    expect(rows[0]).toContain("succeeded");
    expect(rows[1]).toContain("approve");
    expect(rows[1]).toContain("you chose approve");
    expect(rows[2]).toContain("done");
    expect(rows[2]).toContain("finished");
  });

  test("notes a visit's error and a fail end's reason", () => {
    const entries = timelineFor(
      [
        buildVisit({
          id: REVIEW_ID,
          nodeId: "review",
          status: "failed",
          error: { name: "StepFailed", message: "Agent crashed" },
          createdAt: at(10),
        }),
        buildVisit({
          id: DONE_ID,
          nodeId: "stop",
          nodeKind: "fail",
          createdAt: at(20),
        }),
      ],
      {
        endNodeId: "stop",
        error: { name: "NotReproduced", message: "Could not reproduce" },
      },
    );

    expect(entries.map((step) => step.note)).toEqual([
      "Agent crashed",
      "ended · NotReproduced",
    ]);
  });

  test("nests a step's lanes under it by name, counting the ones done", async () => {
    const entries = timelineFor(
      [
        laneVisit(LANE_ONE_VISIT_ID, LANE_ONE_ID, at(10)),
        laneVisit(LANE_TWO_VISIT_ID, LANE_TWO_ID, at(11)),
        laneVisit(LANE_THREE_VISIT_ID, LANE_THREE_ID, at(12), {
          status: "active",
        }),
      ],
      { lanes: threeLanes },
    );
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={null}
        onSelect={() => {}}
      />,
    );

    expect(rowTexts(view)).toHaveLength(1);
    expect(view.getByLabelText("2 of 3 lanes succeeded").textContent).toBe(
      "2/3",
    );
    fireEvent.click(view.getByRole("button", { name: "Expand Review" }));
    const nested = within(view.getByRole("list", { name: "Review visits" }));
    expectRowsToName(nested.getAllByRole("button"), [
      "Item 1",
      "Item 2",
      "Item 3",
    ]);
    fireEvent.click(view.getByRole("button", { name: "Collapse Review" }));
    await waitFor(() => {
      expect(rowTexts(view)).toHaveLength(1);
    });
  });

  test("opens a step with a failed lane by default", () => {
    const entries = timelineFor(
      [
        laneVisit(LANE_ONE_VISIT_ID, LANE_ONE_ID, at(10)),
        laneVisit(LANE_TWO_VISIT_ID, LANE_TWO_ID, at(11), {
          status: "failed",
          error: { name: "StepFailed", message: "Tests failed" },
        }),
      ],
      { lanes: threeLanes.slice(0, 2) },
    );
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={null}
        onSelect={() => {}}
      />,
    );

    const rows = rowTexts(view);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Tests failed");
    expect(rows[0]).toContain("1/2");
    expect(rows[2]).toContain("Item 2");
    expect(view.getByRole("button", { name: "Collapse Review" })).toBeTruthy();
  });

  test("folds a loop's visits into passes and opens the selected one", () => {
    const onSelect = mock((entry: VisitTimelineEntry) => entry.visit.id);
    const entries = timelineFor([
      buildVisit({ id: REVIEW_ID, nodeId: "review", createdAt: at(10) }),
      buildVisit({
        id: REVIEW_PASS_TWO_ID,
        nodeId: "review",
        createdAt: at(20),
      }),
      buildVisit({
        id: REVIEW_PASS_THREE_ID,
        nodeId: "review",
        createdAt: at(30),
      }),
    ]);
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={REVIEW_PASS_TWO_ID}
        onSelect={onSelect}
      />,
    );

    const rows = rowButtons(view);
    expectRowsToName(rows, ["Review", "pass 1", "pass 2", "pass 3"]);
    expect(rows[0]?.getAttribute("aria-current")).toBeNull();
    expect(rows[2]?.getAttribute("aria-current")).toBe("step");
    if (!rows[0] || !rows[1]) throw new Error("Expected step and pass rows");
    fireEvent.click(rows[1]);
    expect(onSelect.mock.results.at(-1)?.value).toBe(REVIEW_ID);
    fireEvent.click(rows[0]);
    expect(onSelect.mock.results.at(-1)?.value).toBe(REVIEW_PASS_THREE_ID);
  });

  test("keeps superseded visits nested under their step behind the toggle", () => {
    const onSelect = mock((entry: VisitTimelineEntry) => entry.visit.id);
    const entries = timelineFor([
      buildVisit({
        id: REVIEW_OLD_ID,
        nodeId: "review",
        status: "superseded",
        createdAt: at(10),
      }),
      buildVisit({
        id: REVIEW_ID,
        nodeId: "review",
        status: "active",
        createdAt: at(20),
      }),
    ]);
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={REVIEW_ID}
        onSelect={onSelect}
      />,
    );

    const [step] = rowButtons(view);
    expect(rowTexts(view)).toHaveLength(1);
    expect(step?.textContent).toContain("queued");
    expect(step?.getAttribute("aria-current")).toBe("step");

    fireEvent.click(view.getByRole("button", { name: "Show 1 superseded" }));
    const nested = within(view.getByRole("list", { name: "Review visits" }));
    const [old] = nested.getAllByRole("button");
    expect(old?.textContent).toContain("Visit 1");
    expect(old?.textContent).toContain("superseded");
    if (!old) throw new Error("Expected the superseded visit's row");
    fireEvent.click(old);
    expect(onSelect.mock.results.at(-1)?.value).toBe(REVIEW_OLD_ID);

    fireEvent.click(view.getByRole("button", { name: "Hide 1 superseded" }));
    expect(view.queryByRole("list", { name: "Review visits" })).toBeNull();
  });

  test("hovering a row names its node for the graph", () => {
    const onHover = mock((nodeId: string | null) => nodeId);
    const entries = timelineFor([
      buildVisit({ id: REVIEW_ID, nodeId: "review", createdAt: at(10) }),
    ]);
    const view = render(
      <VisitTimeline
        entries={entries}
        selectedVisitId={null}
        onSelect={() => {}}
        onHover={onHover}
      />,
    );

    const [row] = rowButtons(view);
    if (!row) throw new Error("Expected the step's row");
    fireEvent.mouseEnter(row);
    expect(onHover.mock.results.at(-1)?.value).toBe("review");
    fireEvent.mouseLeave(row);
    expect(onHover.mock.results.at(-1)?.value).toBeNull();
  });
});
