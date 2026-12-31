import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { installDom } from "@/tests/support/install-dom";
import {
  itemsRun,
  laneOf,
  loopRun,
  visitNamed,
  visitOf,
} from "./rerun-preview.test-helpers";

const dom = installDom();
Object.assign(globalThis, {
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { RerunDialog } = await import("./rerun-dialog");

const onConfirm = mock(() => {});
const onClose = mock(() => {});

type DialogProps = ComponentProps<typeof RerunDialog>;

function renderDialog(
  run: Pick<DialogProps, "execution" | "version">,
  from: string,
  overrides: Partial<DialogProps> = {},
) {
  render(
    <RerunDialog
      {...run}
      visit={visitNamed(run.execution, from)}
      scope="from-here"
      pending={false}
      error=""
      check={{ state: "current" }}
      onRetryCheck={() => {}}
      onConfirm={onConfirm}
      onClose={onClose}
      {...overrides}
    />,
  );
  return within(document.body);
}

const itemsIn = (view: ReturnType<typeof renderDialog>, name: string) =>
  within(view.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

describe("RerunDialog", () => {
  beforeEach(() => {
    onConfirm.mockClear();
    onClose.mockClear();
  });
  afterEach(() => {
    cleanup();
  });

  test("names the step and lane, the attempt and the three groups", () => {
    const view = renderDialog(itemsRun(), "check-0");
    expect(
      view.getByRole("heading", { name: "Re-run from Check edit (Item 1)" }),
    ).toBeTruthy();
    expect(view.getByText(/Starts attempt #3\./).textContent).toBe(
      "Starts attempt #3. Attempt #2 stays in the attempt history.",
    );
    expect(itemsIn(view, "Runs again")).toEqual([
      "Check edit (Item 1)",
      "Ship",
    ]);
    expect(itemsIn(view, "Asks again")).toEqual(["Approve edits"]);
    expect(itemsIn(view, "Carried forward")).toEqual([
      "Plan",
      "Edit file (Item 1, Item 2)",
      "Check edit (Item 2)",
    ]);
  });

  test("words the steps after the first as what ran last time", () => {
    const view = renderDialog(itemsRun(), "check-0");
    expect(view.getByText(/may take a different route/)).toBeTruthy();
  });

  test("re-running all steps names the first step and hides empty groups", () => {
    const view = renderDialog(itemsRun(), "plan", { scope: "all" });
    expect(
      view.getByRole("heading", { name: "Re-run all steps" }),
    ).toBeTruthy();
    expect(view.getByText(/Starts attempt #3 from Plan\./)).toBeTruthy();
    expect(view.queryByRole("list", { name: "Carried forward" })).toBeNull();
  });

  test("the last step alone promises nothing about later steps", () => {
    const view = renderDialog(itemsRun(), "ship");
    expect(itemsIn(view, "Runs again")).toEqual(["Ship"]);
    expect(view.queryByRole("list", { name: "Asks again" })).toBeNull();
    expect(view.queryByText(/may take a different route/)).toBeNull();
  });

  test("marks a wait that asks for a reply", () => {
    const view = renderDialog(loopRun(), "ask");
    expect(itemsIn(view, "Asks again")).toEqual([
      "Which release? · needs a reply",
    ]);
  });

  test("shortens a long list of lanes", () => {
    const { execution, version } = itemsRun();
    const extra = [2, 3, 4, 5, 6];
    const view = renderDialog(
      {
        version,
        execution: {
          ...execution,
          lanes: [
            ...execution.lanes,
            ...extra.map((n) => laneOf(`lane-${String(n)}`, "group", n)),
          ],
          visits: [
            ...execution.visits,
            ...extra.map((n) =>
              visitOf(`edit-${String(n)}`, "edit", {
                from: "plan",
                lane: `lane-${String(n)}`,
              }),
            ),
          ],
        },
      },
      "plan",
    );
    expect(itemsIn(view, "Runs again")).toContain(
      "Edit file (Item 1, Item 2, Item 3 and 4 more)",
    );
  });

  test("says when the preview is a guess", () => {
    const { execution } = itemsRun();
    const view = renderDialog({ execution, version: null }, "check-0");
    expect(view.getByText(/couldn't be loaded/)).toBeTruthy();
  });

  test("confirms and cancels", () => {
    const view = renderDialog(itemsRun(), "ship");
    fireEvent.click(view.getByRole("button", { name: "Start attempt #3" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("while pending, it can't be sent twice, and closing it says it isn't undone", () => {
    const view = renderDialog(itemsRun(), "ship", { pending: true });
    const disabled = (name: string) =>
      view.getByRole("button", { name }).hasAttribute("disabled");
    expect(disabled("Starting…")).toBe(true);
    expect(view.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(view.getByRole("status").textContent).toMatch(
      /Closing this doesn't stop it/,
    );
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("shows why the server refused", () => {
    const view = renderDialog(itemsRun(), "ship", { error: "No free place." });
    expect(view.getByRole("alert").textContent).toBe("No free place.");
  });

  test("while the run is being checked, it can only be closed", () => {
    const view = renderDialog(itemsRun(), "ship", {
      check: { state: "checking" },
    });
    const start = view.getByRole("button", { name: "Start attempt #3" });
    expect(start.hasAttribute("disabled")).toBe(true);
    expect(view.getByRole("status").textContent).toMatch(/Checking/);
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("while blocked, it says why and can only be closed", () => {
    const view = renderDialog(itemsRun(), "ship", {
      blockedReason: "The run has changed.",
    });
    expect(view.getByRole("alert").textContent).toBe("The run has changed.");
    expect(
      view
        .getByRole("button", { name: "Start attempt #3" })
        .hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
