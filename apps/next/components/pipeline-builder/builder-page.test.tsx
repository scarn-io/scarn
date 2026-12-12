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

  test("the start screen's Library lists every entry, starters first, and disables what the builder can't open", async () => {
    const view = renderBuilder();

    expect(
      view.getByRole("heading", { name: "What should happen, and when?" }),
    ).toBeTruthy();
    const list = within(await view.findByRole("list", { name: "Library" }));
    const rows = list.getAllByRole("button");
    expect(rows).toHaveLength(state.library.length);
    const starters = state.library.filter((entry) =>
      entry.tags.includes("starter"),
    );
    starters.forEach((entry, index) => {
      expect(rows[index]?.textContent).toContain(entry.name);
      expect(rows[index]?.hasAttribute("disabled")).toBe(false);
    });
    const closed = state.library.find((entry) => !entry.openable);
    if (closed?.unavailableReason == null) throw new Error("No closed entry");
    const closedRow = list.getByRole("button", {
      name: new RegExp(closed.name),
    });
    expect(closedRow.hasAttribute("disabled")).toBe(true);
    expect(closedRow.textContent).toContain(closed.unavailableReason);
    expect(
      view.getByRole("link", { name: "Pipelines & Automations" }),
    ).toBeTruthy();
  });

  test("picking a starter opens a builder session on it and puts it in the URL", async () => {
    const view = renderBuilder({ welcome: true });
    const list = within(await view.findByRole("list", { name: "Library" }));

    fireEvent.click(
      list.getByRole("button", { name: new RegExp(bugRepro().name) }),
    );

    await waitFor(() => {
      expect(state.pushed).toEqual([
        `/alice/demo/pipelines/new?welcome=1&starter=scarn%2Fbug-repro&session=${SESSION_ID}`,
      ]);
    });
    expect(state.opens).toEqual([{ entryRef: "scarn/bug-repro" }]);
    expect(state.drafts).toEqual([]);
  });

  test("after onboarding the heading asks what it should do first", async () => {
    const view = renderBuilder({ welcome: true });
    await view.findByRole("list", { name: "Library" });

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
      view.getByRole("link", { name: "Back to the library" }).getAttribute("href"),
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

  test("the toolbar's tag filter narrows the Library and links each tag", async () => {
    const view = renderBuilder({ tag: "bugs" });
    const list = within(await view.findByRole("list", { name: "Library" }));
    const tagged = state.library.filter((entry) => entry.tags.includes("bugs"));

    expect(list.getAllByRole("button")).toHaveLength(tagged.length);
    const filter = view.getByRole("button", { name: "Tag: bugs" });
    fireEvent.click(filter);
    const menu = within(await view.findByRole("menu", { name: "Tag" }));
    expect(
      menu.getByRole("menuitem", { name: "Any tag" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines/new");
    expect(
      menu.getByRole("menuitem", { name: "starter" }).getAttribute("href"),
    ).toBe("/alice/demo/pipelines/new?tag=starter");
  });

  test("an unknown starter falls back to the start screen", async () => {
    const view = renderBuilder({ starterKey: "nope" });

    expect(await view.findByText(/no library entry “nope” to open/)).toBeTruthy();
    expect(view.getByRole("list", { name: "Library" })).toBeTruthy();
  });
});
