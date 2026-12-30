import { describe, expect, test } from "bun:test";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import {
  approveVisitId,
  buildExecution,
  fx,
  reviewVisitId,
} from "./execution-detail-view-fixtures";
import {
  dom,
  fireEvent,
  flushAsyncWork,
  renderDetailView,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";

const withReviewRouting = (routing: NodeVisitContract["routing"]) => {
  const execution = buildExecution();
  return {
    ...execution,
    visits: execution.visits.map((visit) =>
      visit.id === reviewVisitId ? { ...visit, routing } : visit,
    ),
  };
};

const openStepMenu = async (view: ReturnType<typeof renderDetailView>) => {
  fireEvent.click(await view.findByRole("button", { name: "Step actions" }));
  return within(await within(document.body).findByRole("menu"));
};

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("Input & output tab", () => {
    test("shows the visit's input, then its result", async () => {
      fx.currentSearchParamsString = "step=review&view=io";

      const view = renderDetailView();

      const panel = within(await view.findByRole("tabpanel"));
      await waitFor(() => {
        expect(panel.getByRole("heading", { name: "Result" })).toBeTruthy();
      });
      const headings = panel
        .getAllByRole("heading")
        .map((heading) => heading.textContent);
      expect(headings.indexOf("Input")).toBeLessThan(
        headings.indexOf("Result"),
      );
      expect(panel.getByText(/"ok": true/)).toBeTruthy();
      expect(panel.queryByRole("heading", { name: "Tasks" })).toBeNull();
      expect(panel.queryByRole("heading", { name: "Routing" })).toBeNull();
      await flushAsyncWork();
    });

    test("shows the visit's error after its result", async () => {
      const execution = buildExecution();
      fx.currentExecution = {
        ...execution,
        visits: execution.visits.map((visit) =>
          visit.id === reviewVisitId
            ? { ...visit, error: { name: "Boom", message: "it broke" } }
            : visit,
        ),
      };
      fx.currentSearchParamsString = "step=review&view=io";

      const view = renderDetailView();

      const panel = within(await view.findByRole("tabpanel"));
      await waitFor(() => {
        expect(panel.getByRole("heading", { name: "Error" })).toBeTruthy();
      });
      const headings = panel
        .getAllByRole("heading")
        .map((heading) => heading.textContent);
      expect(headings.indexOf("Result")).toBeLessThan(
        headings.indexOf("Error"),
      );
      expect(panel.getByText(/it broke/)).toBeTruthy();
      await flushAsyncWork();
    });

    test("a wait node's output is its resolution", async () => {
      fx.currentSearchParamsString = "step=approve&view=io";

      const view = renderDetailView();

      const panel = within(await view.findByRole("tabpanel"));
      await waitFor(() => {
        expect(panel.getByRole("heading", { name: "Resolution" })).toBeTruthy();
      });
      expect(panel.getByText(/Looks right/)).toBeTruthy();
      await flushAsyncWork();
    });
  });

  describe("Artifacts tab", () => {
    test("shows the settled visit's artifacts", async () => {
      fx.currentSearchParamsString = "step=review&view=artifacts";

      const view = renderDetailView();

      const panel = within(await view.findByRole("tabpanel"));
      await waitFor(() => {
        expect(panel.getByText("No artifacts")).toBeTruthy();
      });
      await flushAsyncWork();
    });
  });

  describe("the step's ⋯ menu", () => {
    test("shows the visit's Tasks, times and work branch", async () => {
      fx.currentExecution = buildExecution("succeeded", {
        workBranch: "scarn/review-abc123",
      });
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      expect(menu.getByText("Attempt 1")).toBeTruthy();
      expect(menu.getByText("Done")).toBeTruthy();
      expect(menu.getByText("scarn/review-abc123")).toBeTruthy();
      expect(menu.getByText(/^Started /)).toBeTruthy();
      expect(menu.getByText(/^Finished /)).toBeTruthy();
      await flushAsyncWork();
    });

    test("a wait says who resolved it", async () => {
      fx.currentSearchParamsString = "step=approve";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      expect(menu.getByText(/^Resolved by you · /)).toBeTruthy();
      await flushAsyncWork();
    });

    test("a routing record that took no route says the path ended", async () => {
      fx.currentExecution = withReviewRouting({
        checked: [],
        taken: [],
        notes: [],
      });
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      expect(menu.getByRole("heading", { name: "Routing" })).toBeTruthy();
      expect(menu.getByText("No route matched, path ended")).toBeTruthy();
      await flushAsyncWork();
    });

    test("a routing record that took a route names it", async () => {
      fx.currentExecution = withReviewRouting({
        checked: [],
        taken: [{ kind: "route", index: 0 }],
        notes: [],
      });
      fx.currentSearchParamsString = "step=review";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      expect(menu.getByText(/^Took /)).toBeTruthy();
      expect(menu.queryByText("No route matched, path ended")).toBeNull();
      await flushAsyncWork();
    });

    test("View raw visit data opens the visit's JSON", async () => {
      fx.currentSearchParamsString = "step=approve";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      fireEvent.click(
        menu.getByRole("menuitem", { name: "View raw visit data (JSON)" }),
      );
      const dialog = within(
        await within(document.body).findByRole("dialog", {
          name: "Raw visit data",
        }),
      );
      expect(dialog.getByText(new RegExp(approveVisitId))).toBeTruthy();
      await flushAsyncWork();
    });

    test("Copy link to this step copies the step's URL", async () => {
      const written: string[] = [];
      Object.defineProperty(dom.window.navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (text: string) => {
            written.push(text);
            return Promise.resolve();
          },
        },
      });
      fx.currentSearchParamsString = "step=review&view=io";

      const view = renderDetailView();

      const menu = await openStepMenu(view);
      fireEvent.click(
        menu.getByRole("menuitem", { name: "Copy link to this step" }),
      );
      await waitFor(() => {
        expect(written).toHaveLength(1);
      });
      const url = new URL(written[0] ?? "");
      expect(url.searchParams.get("step")).toBe("review");
      expect(url.searchParams.get("visit")).toBe(reviewVisitId);
      expect(url.searchParams.get("view")).toBe("io");
      await flushAsyncWork();
    });
  });
});
