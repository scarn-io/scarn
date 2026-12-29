/**
 * The Runs query box: typing only edits, Enter applies, Tab completes, Esc
 * closes the dropdown, `/` focuses it, and ignored parts are called out.
 */
import { afterEach, describe, expect, test } from "bun:test";
import "@/components/tasks/tasks-test-support";

const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { RunsSearchBar } = await import("./runs-search-bar");

const page = () => within(document.body);
const input = () => page().getByLabelText<HTMLInputElement>("Search runs");

const renderBar = (
  props: Partial<Parameters<typeof RunsSearchBar>[0]> = {},
) => {
  const submitted: string[] = [];
  render(
    <RunsSearchBar
      value="is:in-progress"
      onSubmit={(query) => {
        submitted.push(query);
      }}
      {...props}
    />,
  );
  return submitted;
};

const type = (value: string) => {
  fireEvent.change(input(), {
    target: { value, selectionStart: value.length },
  });
};

describe("RunsSearchBar", () => {
  afterEach(() => {
    cleanup();
  });

  test("shows the whole query", () => {
    renderBar({ value: 'is:finished pipeline:"Ship it" login' });
    expect(input().value).toBe('is:finished pipeline:"Ship it" login');
  });

  test("typing does not apply the query; Enter does", () => {
    const submitted = renderBar();
    type("is:finished  login ");
    expect(submitted).toEqual([]);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(submitted).toEqual(["is:finished  login"]);
  });

  test("Tab accepts the first suggestion", () => {
    const submitted = renderBar({ value: "" });
    fireEvent.focus(input());
    type("pip");
    expect(page().getByRole("option", { name: /pipeline:/ })).toBeTruthy();
    fireEvent.keyDown(input(), { key: "Tab" });
    expect(input().value).toBe("pipeline:");
    expect(submitted).toEqual([]);
  });

  test("suggests values from the vocabulary", () => {
    renderBar({
      value: "",
      vocabulary: { pipelines: [{ value: "Ship it", hint: "3 runs" }] },
    });
    fireEvent.focus(input());
    type("pipeline:sh");
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input().value).toBe('pipeline:"Ship it" ');
  });

  test("Esc closes the suggestions", () => {
    renderBar({ value: "" });
    fireEvent.focus(input());
    expect(page().queryByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(page().queryByRole("listbox")).toBeNull();
  });

  test("Esc twice puts back the applied query", () => {
    renderBar();
    fireEvent.focus(input());
    type("is:finished");
    fireEvent.keyDown(input(), { key: "Escape" });
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(input().value).toBe("is:in-progress");
  });

  test("/ focuses the box from outside a text field", () => {
    renderBar();
    expect(document.activeElement).not.toBe(input());
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(input());
  });

  test("clear applies the empty query", () => {
    const submitted = renderBar();
    fireEvent.click(page().getByRole("button", { name: "Clear search" }));
    expect(submitted).toEqual([""]);
    expect(input().value).toBe("");
  });

  test("shows the API's problems under the box", () => {
    renderBar({ problems: ["Unknown qualifier “colour:”"] });
    expect(page().getByTestId("runs-query-problems").textContent).toContain(
      "Unknown qualifier “colour:” — those parts are ignored.",
    );
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });

  test("marks a bad qualifier", () => {
    renderBar({ value: "is:in-progress colour:red" });
    const tokens = page().getAllByTestId("runs-query-token");
    expect(tokens.map((token) => token.dataset["invalid"])).toEqual([
      undefined,
      "true",
    ]);
  });

  test("? opens the syntax help", () => {
    renderBar();
    expect(page().queryByRole("region", { name: "Search syntax" })).toBeNull();
    fireEvent.click(page().getByRole("button", { name: "Search syntax" }));
    const help = page().getByRole("region", { name: "Search syntax" });
    expect(help.textContent).toContain("pipeline:");
    fireEvent.click(page().getByRole("button", { name: "Close help" }));
    expect(page().queryByRole("region", { name: "Search syntax" })).toBeNull();
  });
});
