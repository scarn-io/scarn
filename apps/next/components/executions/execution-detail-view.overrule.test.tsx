import { beforeEach, describe, expect, test } from "bun:test";
import {
  type PipelineExecutionContract,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  approveVisitId,
  buildExecution,
  fx,
  getExecutionMock,
  reviewVisitId,
  routeMock,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  type render,
  renderDetailView,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunVersion,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { RUN_NOT_FINISHED_REASON } from "./execution-step-action-guards";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("overrule", () => {
    const when = { path: "result.ok", op: "equal", value: true };
    const shipOrFix = (): PipelineVersionContract => {
      const version = buildRunVersion();
      return {
        ...version,
        definition: {
          ...version.definition,
          nodes: {
            ...(version.definition["nodes"] as Record<string, unknown>),
            review: {
              kind: "step",
              step: "review",
              title: "Review",
              next: {
                routes: [{ when, to: "approve", label: "Ship it" }],
                otherwise: { to: "stop", label: "Fix it" },
                overridable: true,
              },
            },
            stop: { kind: "fail", title: "Stopped" },
          },
        },
      };
    };
    const fanOut = (): PipelineVersionContract => {
      const version = shipOrFix();
      return {
        ...version,
        definition: {
          ...version.definition,
          nodes: {
            ...(version.definition["nodes"] as Record<string, unknown>),
            review: {
              kind: "step",
              step: "review",
              title: "Review",
              next: {
                match: "all",
                routes: [
                  { to: "approve" },
                  { when, to: "approve", label: "Audit" },
                  { when, to: "approve", label: "Notify" },
                ],
                overridable: true,
              },
            },
          },
        },
      };
    };
    const withReviewRouting = (
      execution: PipelineExecutionContract,
      taken: { kind: "route" | "otherwise"; index: number }[],
    ): PipelineExecutionContract => ({
      ...execution,
      visits: execution.visits.map((visit) =>
        visit.id === reviewVisitId
          ? {
              ...visit,
              routing: {
                checked: [
                  {
                    index: 0,
                    when: {
                      kind: "compare",
                      result: true,
                      left: { path: "result.ok", value: true },
                      op: "equal",
                      right: { value: true },
                    },
                    matched: true,
                  },
                ],
                taken,
                overrules: [],
              },
            }
          : visit,
      ),
    });
    const previewOf = (started: string[]) => ({
      data: {
        preview: {
          superseded: [
            { visitId: approveVisitId, nodeId: "approve", status: "succeeded" },
          ],
          cancelledTasks: 0,
          lanesAdded: [],
          lanesRemoved: [],
          mergesRerun: [],
          started,
          reopensRun: true,
          missing: [],
        },
      },
      error: null,
    });
    const body = () => within(document.body);
    const overruleDialog = () =>
      within(body().getByRole("dialog", { name: /Overrule the route/ }));

    async function openDialogFromDrawer(view: ReturnType<typeof render>) {
      await waitFor(() => {
        expect(view.getByRole("button", { name: "Overrule…" })).toBeTruthy();
      });
      fireEvent.click(view.getByRole("button", { name: "Overrule…" }));
      await waitFor(() => {
        expect(
          body().getByRole("dialog", { name: /Overrule the route/ }),
        ).toBeTruthy();
      });
    }

    beforeEach(() => {
      fx.currentVersion = shipOrFix;
      fx.currentExecution = withReviewRouting(buildExecution(), [
        { kind: "route", index: 0 },
      ]);
      fx.currentSearchParamsString = `step=review&details=${reviewVisitId}`;
      fx.routeResponse = (request) =>
        request["preview"] === true
          ? previewOf(["stop"])
          : { data: fx.currentExecution, error: null };
    });

    test("the Route section shows the route taken and the condition checked", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByRole("heading", { name: "Route" })).toBeTruthy();
      });
      expect(view.getByText("Took Ship it")).toBeTruthy();
      expect(view.getByText(/Ship it: result\.ok/)).toBeTruthy();
      await flushAsyncWork();
    });

    test("under match first, previews the chosen route and posts the overrule with the reason", async () => {
      const view = renderDetailView(WRITER);
      await openDialogFromDrawer(view);

      expect(routeMock).not.toHaveBeenCalled();
      fireEvent.click(overruleDialog().getByRole("radio", { name: /Fix it/ }));
      await waitFor(() => {
        expect(
          overruleDialog().getByTestId("overrule-preview").textContent,
        ).toBe(
          "Supersedes 1 visit, starts Stopped, reopens the run as a new attempt",
        );
      });
      expect(fx.routeCalls).toEqual([
        {
          visitId: reviewVisitId,
          body: {
            routes: [{ kind: "otherwise" }],
            reason: "Preview",
            acceptMissing: false,
            preview: true,
          },
        },
      ]);
      const confirm = overruleDialog().getByRole("button", {
        name: "Overrule",
      });
      expect((confirm as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(overruleDialog().getByLabelText(/Reason/), {
        target: { value: "  The tests were flaky  " },
      });
      fireEvent.click(confirm);

      await waitFor(() => {
        expect(fx.routeCalls).toHaveLength(2);
      });
      expect(fx.routeCalls[1]?.body).toEqual({
        routes: [{ kind: "otherwise" }],
        reason: "The tests were flaky",
        acceptMissing: false,
        preview: false,
      });
      await waitFor(() => {
        expect(getExecutionMock).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(
          body().queryByRole("dialog", { name: /Overrule the route/ }),
        ).toBeNull();
      });
      await flushAsyncWork();
    });

    test("under match all, ticks routes, updates the preview and posts the full set", async () => {
      fx.currentVersion = fanOut;
      fx.currentExecution = withReviewRouting(buildExecution(), [
        { kind: "route", index: 0 },
        { kind: "route", index: 1 },
      ]);
      fx.routeResponse = (request) => {
        if (request["preview"] !== true) {
          return { data: fx.currentExecution, error: null };
        }
        const routes = request["routes"] as unknown[];
        return previewOf(routes.length === 3 ? ["approve"] : []);
      };
      const view = renderDetailView(WRITER);
      await openDialogFromDrawer(view);

      const always = overruleDialog().getByRole("checkbox", {
        name: /Always taken/,
      });
      expect((always as HTMLInputElement).checked).toBe(true);
      expect((always as HTMLInputElement).disabled).toBe(true);
      fireEvent.click(
        overruleDialog().getByRole("checkbox", { name: /Notify/ }),
      );
      await waitFor(() => {
        expect(
          overruleDialog().getByTestId("overrule-preview").textContent,
        ).toBe(
          "Supersedes 1 visit, starts approve, reopens the run as a new attempt",
        );
      });
      fireEvent.click(
        overruleDialog().getByRole("checkbox", { name: /Audit/ }),
      );
      await waitFor(() => {
        expect(
          overruleDialog().getByTestId("overrule-preview").textContent,
        ).toBe("Supersedes 1 visit, reopens the run as a new attempt");
      });
      fireEvent.change(overruleDialog().getByLabelText(/Reason/), {
        target: { value: "Notify instead" },
      });
      fireEvent.click(
        overruleDialog().getByRole("button", { name: "Overrule" }),
      );

      await waitFor(() => {
        expect(fx.routeCalls.at(-1)?.body["preview"]).toBe(false);
      });
      expect(fx.routeCalls.at(-1)?.body).toEqual({
        routes: [
          { kind: "route", index: 0 },
          { kind: "route", index: 2 },
        ],
        reason: "Notify instead",
        acceptMissing: false,
        preview: false,
      });
      await flushAsyncWork();
    });

    test("lists missing args and posts acceptMissing once the person continues without them", async () => {
      fx.routeResponse = (request) => {
        if (request["acceptMissing"] !== true) {
          const problem = {
            status: 422,
            detail: "The new route is missing args",
            code: "PIPELINE_RUN_ROUTE_ARGS_MISSING",
            meta: {
              missing: [{ arg: "plan", reference: "steps.review.result.plan" }],
            },
          };
          return { data: null, error: { status: 422, value: problem } };
        }
        return request["preview"] === true
          ? previewOf(["stop"])
          : { data: fx.currentExecution, error: null };
      };
      const view = renderDetailView(WRITER);
      await openDialogFromDrawer(view);

      fireEvent.click(overruleDialog().getByRole("radio", { name: /Fix it/ }));
      await waitFor(() => {
        expect(overruleDialog().getByText("plan")).toBeTruthy();
      });
      expect(
        overruleDialog().getByText("The new route is missing args"),
      ).toBeTruthy();
      fireEvent.click(
        overruleDialog().getByRole("checkbox", {
          name: "Continue without them",
        }),
      );
      await waitFor(() => {
        expect(overruleDialog().getByTestId("overrule-preview")).toBeTruthy();
      });
      fireEvent.change(overruleDialog().getByLabelText(/Reason/), {
        target: { value: "Plan isn't needed" },
      });
      fireEvent.click(
        overruleDialog().getByRole("button", { name: "Overrule" }),
      );

      await waitFor(() => {
        expect(fx.routeCalls.at(-1)?.body["preview"]).toBe(false);
      });
      expect(fx.routeCalls.at(-1)?.body["acceptMissing"]).toBe(true);
      await flushAsyncWork();
    });

    test("shows Overrule disabled with the reason until the run settles", async () => {
      fx.currentExecution = withReviewRouting(buildExecution("waiting"), [
        { kind: "route", index: 0 },
      ]);
      const view = renderDetailView(WRITER);

      const button = await waitFor(() =>
        view.getByRole("button", { name: "Overrule…" }),
      );
      expect(button.hasAttribute("disabled")).toBe(true);
      const reasonId = button.getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(reasonId)?.textContent).toBe(
        RUN_NOT_FINISHED_REASON,
      );
      fireEvent.click(button);
      expect(body().queryByRole("dialog", { name: /Overrule/ })).toBeNull();
      expect(routeMock).not.toHaveBeenCalled();
      await flushAsyncWork();
    });

    test("has no Overrule button when no route is overridable", async () => {
      fx.currentVersion = buildRunVersion;
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByRole("heading", { name: "Route" })).toBeTruthy();
      });
      expect(view.queryByRole("button", { name: "Overrule…" })).toBeNull();
      await flushAsyncWork();
    });

    test("has no Overrule button without executions:write", async () => {
      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByRole("heading", { name: "Route" })).toBeTruthy();
      });
      expect(view.queryByRole("button", { name: "Overrule…" })).toBeNull();
      await flushAsyncWork();
    });

    test("a run that ended at a fail node by an overridable rule offers to overrule it", async () => {
      const stopVisitId = "019e9a92-b432-73e8-9341-3519156fa713";
      const base = withReviewRouting(buildExecution(), [
        { kind: "otherwise", index: 0 },
      ]);
      const review = base.visits.find((visit) => visit.id === reviewVisitId);
      if (!review) throw new Error("review visit missing");
      fx.currentExecution = {
        ...base,
        runStatus: "failed",
        status: "failed",
        endNodeId: "stop",
        visits: [
          review,
          buildVisit({
            id: stopVisitId,
            nodeId: "stop",
            nodeKind: "fail",
            fromVisitId: review.id,
            transition: { kind: "otherwise", index: 0 },
            status: "failed",
            createdAt: "2026-06-05T12:00:11.000Z",
          }),
        ],
      };
      fx.currentSearchParamsString = "";
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Ended at Stopped by rule.")).toBeTruthy();
      });
      fireEvent.click(view.getByRole("button", { name: "Overrule…" }));
      await waitFor(() => {
        expect(
          body().getByRole("dialog", { name: "Overrule the route of Review" }),
        ).toBeTruthy();
      });
      await flushAsyncWork();
    });
  });
});
