import { afterEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import {
  parseUuidV7,
  type PipelineExecutionContract,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  buildRunExecution,
  buildRunVersion,
  buildTask,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";
import {
  itemsRun,
  sideLaneRun,
  visitNamed,
} from "./rerun-preview.test-helpers";

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
  usePathname: () => "/tester/demo/runs/x",
  useSearchParams: () => new URLSearchParams(),
}));

installDom();

Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

const { cleanup, fireEvent, render } = await import("@testing-library/react");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { RUN_NOT_FINISHED_REASON, RUN_NOT_SETTLED_REASON } =
  await import("./execution-step-action-guards");
const { buildExecutionStepItems } = await import("./execution-step-items");
const { StepDraftsProvider, useQuoteInDraft } = await import("./step-drafts");
const { StepMessageBox } = await import("./step-message-box");

const PROJECT_ID = "019e709b-574f-742c-8fda-00a1bcc71b9d";
const TASK_RUN = buildTask({
  id: "019e9a92-b432-73e8-9341-3519156fa699",
  projectId: PROJECT_ID,
});
const VISIT = buildVisit({
  id: "019e9a92-b432-73e8-9341-3519156fa698",
  nodeId: "review",
  tasks: [buildVisitTask({ taskId: TASK_RUN.id })],
});
const sendVisitMessage = mock(() => Promise.resolve({ ok: true as const }));

function QuoteButton() {
  const quoteInDraft = useQuoteInDraft(VISIT.id);
  return (
    <button
      type="button"
      onClick={() => {
        quoteInDraft?.("v1 client");
      }}
    >
      Quote
    </button>
  );
}

const boxFor = (
  runStatus: PipelineExecutionContract["runStatus"],
  visit = VISIT,
) => {
  const execution = buildRunExecution({
    id: "019e9a92-b432-73e8-9341-3519156fa696",
    runStatus,
    visits: [visit],
  });
  const stepItems = buildExecutionStepItems({
    execution,
    version: buildRunVersion(),
  });
  const step = stepItems.find((item) => item.nodeId === "review");
  if (!step) throw new Error("review step missing");
  return (
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={["executions:write"]}
    >
      <StepDraftsProvider>
        <QuoteButton />
        <StepMessageBox
          execution={execution}
          version={buildRunVersion()}
          step={step}
          stepItems={stepItems}
          visit={visit}
          selectedTask={TASK_RUN}
          isMutating={false}
          pathname="/tester/demo/runs/x"
          searchParams={new URLSearchParams()}
          sendVisitMessage={sendVisitMessage}
        />
      </StepDraftsProvider>
    </ProjectRouteProvider>
  );
};

const inputOf = (view: ReturnType<typeof render>) =>
  view.getByLabelText("Message to this step") as HTMLTextAreaElement;

describe("StepMessageBox when the run starts again", () => {
  afterEach(() => {
    cleanup();
    sendVisitMessage.mockClear();
  });

  test("keeps a draft, with the reason, and offers it again once the run settles", () => {
    const view = render(boxFor("succeeded"));
    fireEvent.click(view.getByRole("button", { name: "Retry with steering" }));
    fireEvent.change(inputOf(view), { target: { value: "Use the v2 API" } });

    view.rerender(boxFor("active"));
    expect(inputOf(view).value).toBe("Use the v2 API");
    expect(inputOf(view).disabled).toBe(true);
    expect(view.getByText(RUN_NOT_SETTLED_REASON)).toBeTruthy();
    fireEvent.click(
      view.getByRole("button", { name: "Send & re-run from here" }),
    );
    expect(sendVisitMessage).not.toHaveBeenCalled();

    view.rerender(boxFor("succeeded"));
    expect(inputOf(view).value).toBe("Use the v2 API");
    expect(inputOf(view).disabled).toBe(false);
  });

  test("cancelling the draft goes back to the pills, with Ask available", () => {
    const view = render(boxFor("succeeded"));
    fireEvent.click(view.getByRole("button", { name: "Retry with steering" }));
    view.rerender(boxFor("active"));

    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.queryByLabelText("Message to this step")).toBeNull();
    expect(
      view
        .getByRole("button", { name: "Ask a question about this" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  test("disables only the pill on a step in a lane, without suggesting to cancel", () => {
    const laneId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa722");
    const view = render(boxFor("active", { ...VISIT, laneId }));

    expect(view.queryByLabelText("Message to this step")).toBeNull();
    expect(
      view
        .getByRole("button", { name: "Retry with steering" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(view.getByText(RUN_NOT_FINISHED_REASON)).toBeTruthy();
  });

  test("keeps the composer for a quote", () => {
    const view = render(boxFor("active"));
    fireEvent.click(view.getByRole("button", { name: "Quote" }));

    expect(view.getByTestId("composer-quote").textContent).toBe("v1 client");
    expect(view.getByText(RUN_NOT_SETTLED_REASON)).toBeTruthy();
  });
});

describe("StepMessageBox naming what a send re-runs", () => {
  afterEach(() => {
    cleanup();
  });

  const consequence = (
    run: {
      execution: PipelineExecutionContract;
      version: PipelineVersionContract;
    },
    name: string,
    version: PipelineVersionContract | null,
  ) => {
    const visit = {
      ...visitNamed(run.execution, name),
      tasks: [buildVisitTask({ taskId: TASK_RUN.id })],
    };
    const stepItems = buildExecutionStepItems(run);
    const step = stepItems.find((item) => item.nodeId === visit.nodeId);
    if (!step) throw new Error(`${visit.nodeId} step missing`);
    const view = render(
      <ProjectRouteProvider
        username="tester"
        projectSlug="demo"
        projectId={PROJECT_ID}
        isMember
        permissions={["executions:write"]}
      >
        <StepDraftsProvider>
          <QuoteButton />
          <StepMessageBox
            execution={run.execution}
            version={version}
            step={step}
            stepItems={stepItems}
            visit={visit}
            selectedTask={TASK_RUN}
            isMutating={false}
            pathname="/tester/demo/runs/x"
            searchParams={new URLSearchParams()}
            sendVisitMessage={sendVisitMessage}
          />
        </StepDraftsProvider>
      </ProjectRouteProvider>,
    );
    fireEvent.click(view.getByRole("button", { name: "Retry with steering" }));
    fireEvent.change(inputOf(view), { target: { value: "Go" } });
    return view.getByText(/^Re-runs /).textContent;
  };

  test("leaves out a later step in another lane", () => {
    const run = sideLaneRun();
    expect(consequence(run, "fix", run.version)).toBe(
      "Re-runs Fix, then Report",
    );
  });

  test("leaves out a merge its lane can't reach", () => {
    const run = sideLaneRun();
    expect(consequence(run, "notify", run.version)).toBe("Re-runs Notify");
  });

  test("names the lane of a step that ran in several, and what asks again", () => {
    const run = itemsRun();
    expect(consequence(run, "check-0", run.version)).toBe(
      "Re-runs Check edit (Item 1), then Ship · asks again: Approve edits",
    );
  });

  test("without the version, still uses the steps' titles", () => {
    expect(consequence(sideLaneRun(), "fix", null)).toBe(
      "Re-runs Fix, then Report",
    );
  });
});
