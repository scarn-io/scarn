import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import { FindingsCard, findingsSummary } from "./findings-card";

installDom();

afterEach(() => {
  cleanup();
});

const result = {
  verdict: "pass",
  score: 0.92,
  flaky: false,
  notes: "line\n".repeat(10),
  issues: [{ file: "a.ts", line: 3 }],
};

describe("findingsSummary", () => {
  test("lists the first scalar fields and counts the rest", () => {
    expect(findingsSummary(result)).toBe(
      "verdict: pass · score: 0.92 · flaky: false · 2 more",
    );
  });

  test("a bare value summarises as itself", () => {
    expect(findingsSummary("all good")).toBe("all good");
    expect(findingsSummary([1, 2])).toBe("2 items");
  });
});

describe("FindingsCard", () => {
  test("open: renders every field, nested values as a list", () => {
    const view = render(
      <FindingsCard result={result} defaultOpen onOpenDetails={() => {}} />,
    );
    expect(view.getByText("verdict")).toBeTruthy();
    expect(view.getByText("pass")).toBeTruthy();
    expect(view.getByText("a.ts")).toBeTruthy();
    expect(view.getByText("Show more")).toBeTruthy();
  });

  test("collapsed: one line until clicked", () => {
    const view = render(
      <FindingsCard
        result={result}
        defaultOpen={false}
        onOpenDetails={() => {}}
      />,
    );
    expect(view.queryByText("a.ts")).toBeNull();
    expect(view.getByText(/verdict: pass/)).toBeTruthy();
    fireEvent.click(view.getByRole("button", { expanded: false }));
    expect(view.getByText("a.ts")).toBeTruthy();
  });

  test("Open in details calls back", () => {
    const onOpenDetails = mock(() => {});
    const view = render(
      <FindingsCard
        result={result}
        defaultOpen={false}
        onOpenDetails={onOpenDetails}
      />,
    );
    fireEvent.click(view.getByText("Open in details"));
    expect(onOpenDetails).toHaveBeenCalledTimes(1);
  });
});
