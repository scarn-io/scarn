import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type {
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import { idOf, itemsRun, visitNamed } from "./rerun-preview.test-helpers";
import type { VisitActionOutcome } from "./use-execution-detail";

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

const { act, cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { useRerunDialog } = await import("./use-rerun-dialog");

const { execution: RUN, version } = itemsRun();
const START = "Start attempt #3";

let settle: (outcome: VisitActionOutcome) => void = () => {};
const rerunVisit = mock((visitId: string) => {
  void visitId;
  return new Promise<VisitActionOutcome>((resolve) => {
    settle = resolve;
  });
});
let settleReload: (outcome: VisitActionOutcome) => void = () => {};
const landed = () => Promise.resolve<VisitActionOutcome>({ ok: true });
const reload = mock(landed);
const reportingReload = () =>
  new Promise<VisitActionOutcome>((resolve) => {
    settleReload = resolve;
  });
const onStarted = mock((visitId: string) => {
  void visitId;
});

function Page({
  execution,
  from,
  loadedVersion = version,
}: {
  execution: PipelineExecutionContract;
  from: string;
  loadedVersion?: PipelineVersionContract | null;
}) {
  const { openRerun, dialog } = useRerunDialog({
    execution,
    version: loadedVersion,
    rerunVisit,
    reload,
    onStarted: (visit) => {
      onStarted(visit.id);
    },
  });
  return (
    <>
      <button
        onClick={() => {
          openRerun(visitNamed(RUN, from), "from-here");
        }}
      >
        Open
      </button>
      {dialog}
    </>
  );
}

const settled = () =>
  act(async () => {
    await Promise.resolve();
  });

async function openDialog(from = "ship", execution = RUN) {
  const page = render(<Page execution={execution} from={from} />);
  fireEvent.click(page.getByText("Open"));
  await settled();
  return {
    view: within(document.body),
    deliver: (next: PipelineExecutionContract) => {
      page.rerender(<Page execution={next} from={from} />);
    },
  };
}

type View = Awaited<ReturnType<typeof openDialog>>["view"];

const isOpen = (view: View) => view.queryByRole("dialog") !== null;
const startButton = (view: View, name = START) =>
  view.getByRole("button", { name });
const finish = (outcome: VisitActionOutcome) =>
  act(async () => {
    settle(outcome);
    await Promise.resolve();
  });

const withSuperseded = (
  execution: PipelineExecutionContract,
  name: string,
): PipelineExecutionContract => ({
  ...execution,
  visits: execution.visits.map((visit) =>
    visit.id === idOf(name) ? { ...visit, status: "superseded" } : visit,
  ),
});

describe("useRerunDialog", () => {
  beforeEach(() => {
    rerunVisit.mockClear();
    reload.mockReset();
    reload.mockImplementation(landed);
    onStarted.mockClear();
  });
  afterEach(() => {
    cleanup();
  });

  test("opens on the visit, and closes without sending", async () => {
    const { view } = await openDialog();
    expect(
      view.getByRole("heading", { name: "Re-run from Ship" }),
    ).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(isOpen(view)).toBe(false);
    expect(rerunVisit).not.toHaveBeenCalled();
  });

  test("doesn't open on a visit that can't be re-run", async () => {
    const { view } = await openDialog("ship", withSuperseded(RUN, "ship"));
    expect(isOpen(view)).toBe(false);
  });

  test("sends once, stays open until it succeeds, then says it started", async () => {
    const { view } = await openDialog();
    const start = startButton(view);
    act(() => {
      start.click();
      start.click();
    });
    expect(rerunVisit.mock.calls).toEqual([[idOf("ship")]]);
    expect(startButton(view, "Starting…").hasAttribute("disabled")).toBe(true);
    expect(onStarted).not.toHaveBeenCalled();

    await finish({ ok: true });
    expect(isOpen(view)).toBe(false);
    expect(onStarted.mock.calls).toEqual([[idOf("ship")]]);
  });

  test("keeps a refusal in the dialog, clears it on retry and on reopening", async () => {
    const { view } = await openDialog();
    fireEvent.click(startButton(view));
    await finish({ ok: false, error: "No free place." });
    expect(view.getByRole("alert").textContent).toBe("No free place.");
    expect(onStarted).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(2);

    fireEvent.click(startButton(view));
    expect(rerunVisit).toHaveBeenCalledTimes(2);
    expect(view.queryByRole("alert")).toBeNull();
    await finish({ ok: false, error: "No free place." });

    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    fireEvent.click(view.getByText("Open"));
    expect(view.queryByRole("alert")).toBeNull();
  });

  test("a poll that changes nothing about the re-run leaves it ready", async () => {
    const { view, deliver } = await openDialog();
    deliver({ ...RUN, updatedAt: "2026-06-05T13:00:00.000Z" });
    expect(startButton(view).hasAttribute("disabled")).toBe(false);
  });

  test("another attempt blocks it and keeps showing what was opened", async () => {
    const { view, deliver } = await openDialog();
    deliver({ ...RUN, attemptNumber: 3 });
    expect(view.getByRole("alert").textContent).toMatch(/changed/);
    expect(startButton(view).hasAttribute("disabled")).toBe(true);
    fireEvent.click(startButton(view));
    expect(rerunVisit).not.toHaveBeenCalled();

    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    fireEvent.click(view.getByText("Open"));
    await settled();
    expect(startButton(view, "Start attempt #4").hasAttribute("disabled")).toBe(
      false,
    );
  });

  test("a superseded visit or a run that started again blocks it", async () => {
    const { view, deliver } = await openDialog();
    deliver(withSuperseded(RUN, "ship"));
    expect(startButton(view).hasAttribute("disabled")).toBe(true);
    deliver({ ...RUN, runStatus: "active" });
    expect(startButton(view).hasAttribute("disabled")).toBe(true);
  });

  test("its own attempt arriving before the response isn't a change", async () => {
    const { view, deliver } = await openDialog();
    fireEvent.click(startButton(view));
    deliver({ ...RUN, attemptNumber: 3, runStatus: "active" });
    expect(view.queryByRole("alert")).toBeNull();
    await finish({ ok: true });
    expect(isOpen(view)).toBe(false);
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  test("can't be confirmed until the reload made on opening has landed", async () => {
    reload.mockImplementation(reportingReload);
    const { view, deliver } = await openDialog();
    expect(view.getByRole("status").textContent).toMatch(/Checking/);
    fireEvent.click(startButton(view));
    expect(rerunVisit).not.toHaveBeenCalled();

    await act(async () => {
      deliver({ ...RUN, attemptNumber: 3 });
      settleReload({ ok: true });
      await Promise.resolve();
    });
    expect(view.getByRole("alert").textContent).toMatch(/changed/);
    expect(startButton(view).hasAttribute("disabled")).toBe(true);
  });

  test("a failed reload says so, and is tried again before it can be confirmed", async () => {
    reload.mockImplementation(reportingReload);
    const { view } = await openDialog();
    await act(async () => {
      settleReload({ ok: false, error: "The server is down." });
      await Promise.resolve();
    });
    expect(view.getByRole("alert").textContent).toMatch(/The server is down\./);
    expect(startButton(view).hasAttribute("disabled")).toBe(true);

    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(2);
    await act(async () => {
      settleReload({ ok: true });
      await Promise.resolve();
    });
    expect(view.queryByRole("alert")).toBeNull();
    fireEvent.click(startButton(view));
    expect(rerunVisit).toHaveBeenCalledTimes(1);
  });

  test("a reload from an earlier opening doesn't unblock this one", async () => {
    reload.mockImplementation(reportingReload);
    const { view } = await openDialog();
    const settleFirst = settleReload;
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    fireEvent.click(view.getByText("Open"));
    await act(async () => {
      settleFirst({ ok: true });
      await Promise.resolve();
    });
    expect(startButton(view).hasAttribute("disabled")).toBe(true);
  });

  test("uses a pipeline version that loads after it opened", async () => {
    const page = render(
      <Page execution={RUN} from="check-0" loadedVersion={null} />,
    );
    fireEvent.click(page.getByText("Open"));
    const view = within(document.body);
    expect(view.getByText(/couldn't be loaded/)).toBeTruthy();
    page.rerender(<Page execution={RUN} from="check-0" />);
    expect(view.queryByText(/couldn't be loaded/)).toBeNull();
    await settled();
  });

  test("a reload that loses the pipeline version keeps the one it opened with", async () => {
    const page = render(<Page execution={RUN} from="check-0" />);
    fireEvent.click(page.getByText("Open"));
    await settled();
    page.rerender(<Page execution={RUN} from="check-0" loadedVersion={null} />);
    expect(within(document.body).queryByText(/couldn't be loaded/)).toBeNull();
  });

  test("closed while starting, it comes back only if the re-run is refused", async () => {
    const { view } = await openDialog();
    fireEvent.click(startButton(view));
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    expect(isOpen(view)).toBe(false);

    fireEvent.click(view.getByText("Open"));
    expect(startButton(view, "Starting…").hasAttribute("disabled")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Close" }));

    await finish({ ok: false, error: "No free place." });
    expect(view.getByRole("alert").textContent).toBe("No free place.");

    fireEvent.click(startButton(view));
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    await finish({ ok: true });
    expect(isOpen(view)).toBe(false);
    expect(rerunVisit).toHaveBeenCalledTimes(2);
    expect(onStarted).toHaveBeenCalledTimes(1);
  });

  test("closes when the page moves to another run, and ignores the late response", async () => {
    const { view, deliver } = await openDialog();
    fireEvent.click(startButton(view));
    deliver({ ...RUN, id: idOf("other") });
    expect(isOpen(view)).toBe(false);
    await finish({ ok: true });
    expect(onStarted).not.toHaveBeenCalled();

    fireEvent.click(view.getByText("Open"));
    await settled();
    expect(startButton(view).hasAttribute("disabled")).toBe(false);
  });
});
