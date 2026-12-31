import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { installDom } from "@/tests/support/install-dom";

const replace = mock((href: string) => {
  void href;
});
void mock.module("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/run",
}));

installDom();
const { cleanup, renderHook } = await import("@testing-library/react");
const { useAttemptNavigation, useShownAttempt } =
  await import("./use-shown-attempt");

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);

const triage = buildVisit({ id: id("1"), nodeId: "triage" });
const review1 = buildVisit({ id: id("2"), nodeId: "review" });
const review2 = buildVisit({
  id: id("3"),
  nodeId: "review",
  attemptNumber: 2,
  status: "active",
});
const replaced = {
  ...review1,
  status: "superseded",
  supersededInAttempt: 2,
  statusBeforeSuperseded: "succeeded",
} as const;

const before = buildRunExecution({
  id: id("e1"),
  attempts: [buildRunAttempt({ number: 1 })],
  visits: [triage, review1],
});
const after = buildRunExecution({
  id: id("e1"),
  attemptNumber: 2,
  attempts: [buildRunAttempt({ number: 1 }), buildRunAttempt({ number: 2 })],
  visits: [triage, replaced, review2],
});

const renders: { number: number | undefined; params: string }[] = [];

const useHarness = ({
  run,
  search,
}: {
  run: PipelineExecutionContract;
  search: string;
}) => {
  const params = new URLSearchParams(search);
  const attempt = useShownAttempt(run, params);
  renders.push({
    number: attempt.shown?.number,
    params: attempt.params.toString(),
  });
  const nodeId = params.get("step") ?? "review";
  const visits = attempt.shown?.execution.visits ?? [];
  const visit =
    visits.find((candidate) => candidate.id === params.get("visit")) ??
    visits.find((candidate) => candidate.nodeId === nodeId) ??
    null;
  const navigation = useAttemptNavigation({
    run,
    shown: attempt.shown,
    params: attempt.params,
    pathname: "/run",
    selected: { nodeId, visit },
  });
  return { ...attempt, ...navigation };
};

const render = (run: PipelineExecutionContract, search: string) =>
  renderHook(useHarness, { initialProps: { run, search } });

describe("useShownAttempt", () => {
  beforeEach(() => {
    replace.mockClear();
  });
  afterEach(() => {
    cleanup();
  });

  test("pins an earlier attempt the link only implied, and leaves the latest alone", () => {
    const implied = render(after, `step=review&visit=${review1.id}`);
    expect(implied.result.current.shown?.number).toBe(1);
    expect(implied.result.current.params.get("attempt")).toBe("1");

    const latest = render(after, "step=review");
    expect(latest.result.current.shown?.number).toBe(2);
    expect(latest.result.current.params.toString()).toBe("step=review");
  });

  test("a viewer on the latest follows a new attempt that replaces their visit", () => {
    const search = `step=review&visit=${review1.id}`;
    const hook = render(before, search);
    hook.rerender({ run: after, search });
    expect(replace.mock.calls.map(([href]) => href)).toEqual([
      "/run?step=review",
    ]);
  });

  test("a viewer whose link names the latest attempt follows too", () => {
    const hook = render(before, "attempt=1&step=triage");
    hook.rerender({ run: after, search: "attempt=1&step=triage" });
    expect(replace.mock.calls.map(([href]) => href)).toEqual([
      "/run?step=triage",
    ]);
  });

  test("a link without a visit needs no change to follow", () => {
    const hook = render(before, "step=review");
    hook.rerender({ run: after, search: "step=review" });
    expect(hook.result.current.shown?.number).toBe(2);
    expect(replace).not.toHaveBeenCalled();
  });

  test("the new attempt is shown at once, not after the URL has changed", () => {
    for (const search of [
      `step=review&visit=${review1.id}`,
      `visit=${review1.id}`,
      "attempt=1&step=review",
    ]) {
      const hook = render(before, search);
      renders.length = 0;
      hook.rerender({ run: after, search });
      hook.rerender({ run: after, search });
      expect(new Set(renders.map(({ number }) => number))).toEqual(
        new Set([2]),
      );
      expect(hook.result.current.params.toString()).toBe("step=review");
      expect(replace).toHaveBeenCalledTimes(1);

      hook.rerender({ run: after, search: "step=review" });
      hook.rerender({ run: after, search: "attempt=1&step=review" });
      expect(hook.result.current.shown?.number).toBe(1);
      expect(replace).toHaveBeenCalledTimes(1);
      replace.mockClear();
      cleanup();
    }
  });

  test("following again before the URL has changed moves on to the newest", () => {
    const search = `step=review&visit=${review1.id}`;
    const hook = render(before, search);
    hook.rerender({ run: after, search });
    hook.rerender({
      run: {
        ...after,
        attemptNumber: 3,
        attempts: [...after.attempts, buildRunAttempt({ number: 3 })],
      },
      search,
    });
    expect(hook.result.current.shown?.number).toBe(3);
  });

  test("following clears the replaced visit's ?run=", () => {
    const search = "step=review&view=logs&run=1";
    const hook = render(before, search);
    hook.rerender({ run: after, search });
    expect(hook.result.current.params.get("run")).toBeNull();
    expect(replace.mock.calls.map(([href]) => href)).toEqual([
      "/run?step=review&view=logs",
    ]);
  });

  test("a visit carried into the new attempt keeps its ?run=", () => {
    const search = "step=triage&view=logs&run=1";
    const hook = render(before, search);
    hook.rerender({ run: after, search });
    expect(hook.result.current.params.toString()).toBe(search);
    expect(replace).not.toHaveBeenCalled();
  });

  test("a step the new attempt hasn't reached gives way to where it is", () => {
    const done = buildVisit({ id: id("4"), nodeId: "done" });
    const hook = render(
      { ...before, visits: [...before.visits, done] },
      "step=done",
    );
    hook.rerender({
      run: {
        ...after,
        visits: [
          ...after.visits,
          { ...replaced, id: done.id, nodeId: done.nodeId },
        ],
      },
      search: "step=done",
    });
    expect(replace.mock.calls.map(([href]) => href)).toEqual([
      "/run?step=review",
    ]);
  });

  test("a viewer on an earlier attempt stays when another starts", () => {
    const search = "attempt=1&step=review";
    const hook = render(after, search);
    hook.rerender({
      run: {
        ...after,
        attemptNumber: 3,
        attempts: [...after.attempts, buildRunAttempt({ number: 3 })],
      },
      search,
    });
    expect(hook.result.current.shown?.number).toBe(1);
    expect(replace).not.toHaveBeenCalled();
  });

  test("a visit outside the shown attempt opens in the last one showing it", () => {
    const hook = render(after, "attempt=2&step=review");
    const { paramsShowing } = hook.result.current;
    expect(paramsShowing(review1.id).get("attempt")).toBe("1");
    expect(paramsShowing(review2.id).get("attempt")).toBe("2");
    expect(paramsShowing(null).get("attempt")).toBe("2");
  });
});
