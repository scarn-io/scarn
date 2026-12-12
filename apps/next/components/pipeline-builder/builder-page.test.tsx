/**
 * The pipeline builder: the start screen lists the starters beside the
 * prompt box; picking one opens a builder session and puts it in the URL.
 * The workspace shows the session's latest draft as the real graph, with
 * validation warnings on the node they name.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  SESSION_ID,
  bugRepro,
  cleanup,
  draftOf,
  fireEvent,
  renderBuilder,
  renderSession,
  resetBuilderState,
  saveButton,
  state,
  waitFor,
  within,
} from "./builder-page-test-support";

describe("BuilderPage", () => {
  beforeEach(() => {
    resetBuilderState();
  });

  afterEach(() => {
    cleanup();
  });

  test("the start screen lists every starter", async () => {
    const view = renderBuilder();

    expect(
      view.getByRole("heading", { name: "What should happen, and when?" }),
    ).toBeTruthy();
    const list = within(await view.findByRole("list", { name: "Starters" }));
    expect(list.getAllByRole("button")).toHaveLength(state.starters.length);
    expect(
      view.getByRole("link", { name: "Pipelines & Automations" }),
    ).toBeTruthy();
  });

  test("picking a starter opens a builder session on it and puts it in the URL", async () => {
    const view = renderBuilder({ welcome: true });
    const list = within(await view.findByRole("list", { name: "Starters" }));

    fireEvent.click(
      list.getByRole("button", { name: new RegExp(bugRepro().name) }),
    );

    await waitFor(() => {
      expect(state.pushed).toEqual([
        `/alice/demo/pipelines/new?welcome=1&starter=bug-repro&session=${SESSION_ID}`,
      ]);
    });
    expect(state.opens).toEqual([{ starterKey: "bug-repro" }]);
    expect(state.drafts).toEqual([]);
  });

  test("after onboarding the heading asks what it should do first", async () => {
    const view = renderBuilder({ welcome: true });
    await view.findByRole("list", { name: "Starters" });

    expect(
      view.getByRole("heading", { name: "What should it do first?" }),
    ).toBeTruthy();
    expect(view.getByText("demo is set up")).toBeTruthy();
  });

  test("a session shows its starter's name, trigger and intro and its draft's graph", async () => {
    const view = renderSession();
    const starter = bugRepro();

    expect(
      await view.findByRole("heading", { name: starter.name }),
    ).toBeTruthy();
    expect(view.getByText(`· ${starter.trigger}`)).toBeTruthy();
    expect(
      within(
        view.getByRole("region", { name: "Chat" }),
      ).getByText(new RegExp(starter.pitch.slice(0, 20))),
    ).toBeTruthy();
    const graph = within(
      await view.findByRole("list", { name: "Pipeline graph" }),
    );
    expect(graph.getByText("quality")).toBeTruthy();
    expect(graph.getByText("fix")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Back to starters" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines/new");
    expect(saveButton(view).disabled).toBe(false);
    expect(view.queryByText("On")).toBeNull();
    expect(state.drafts).toEqual([]);
  });

  test("reloading on a session shows its latest draft, not the starter", async () => {
    const starter = bugRepro();
    const pipeline = structuredClone(starter.pipeline);
    pipeline["title"] = "Reproduce bugs, edited";
    const nodes = pipeline["nodes"] as Record<string, unknown>;
    delete nodes["fix"];
    const test = nodes["test"] as Record<string, unknown>;
    test["next"] = { routes: [{ to: "done" }] };
    const review = nodes["review"] as Record<string, unknown> | undefined;
    if (review) review["next"] = { routes: [{ to: "done" }] };
    state.latest = { ...draftOf(starter), pipeline };

    const view = renderSession(null);

    expect(
      await view.findByRole("heading", { name: "Reproduce bugs, edited" }),
    ).toBeTruthy();
    const graph = within(
      await view.findByRole("list", { name: "Pipeline graph" }),
    );
    expect(graph.getByText("quality")).toBeTruthy();
    expect(graph.queryByText("fix")).toBeNull();
    expect(state.opens).toEqual([]);
    expect(state.drafts).toEqual([]);
  });

  test("the switch shows the draft's automation", async () => {
    const view = renderSession();

    fireEvent.click(await view.findByRole("button", { name: "Automation" }));

    const graph = within(
      await view.findByRole("list", { name: "Automation graph" }),
    );
    expect(graph.getByText(bugRepro().name)).toBeTruthy();
  });

  test("an ungated side effect shows on the step that has it", async () => {
    const starter = bugRepro();
    const pipeline = structuredClone(starter.pipeline);
    const nodes = pipeline["nodes"] as Record<string, Record<string, unknown>>;
    const test = nodes["test"];
    if (!test) throw new Error("No test node");
    test["next"] = { routes: [{ to: "fix" }] };
    state.latest = { ...draftOf(starter), pipeline };

    const view = renderSession();

    const fix = within(await view.findByTestId("node-fix"));
    expect(fix.getByText("PIPELINE_UNGATED_SIDE_EFFECT")).toBeTruthy();
    expect(fix.getByText("1 validation issue(s)")).toBeTruthy();
    expect(
      within(view.getByTestId("node-quality")).queryByText(
        "PIPELINE_UNGATED_SIDE_EFFECT",
      ),
    ).toBeNull();
  });

  test("an unknown starter falls back to the start screen", async () => {
    const view = renderBuilder({ starterKey: "nope" });

    expect(await view.findByText(/no starter called/)).toBeTruthy();
    expect(view.getByRole("list", { name: "Starters" })).toBeTruthy();
  });
});
