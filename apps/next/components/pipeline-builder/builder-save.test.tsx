/**
 * The builder's Save: it saves the session and says what happens next. A
 * session that opened without a draft (a key clash) offers Rename, which
 * drafts the bundle under the new key; a stale base says who changed what.
 * The header's Key is the setup's base key; keys Save would take from git
 * or another setup offer only a rename to a free one.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  PIPELINE_DEFINITION_ID,
  bugRepro,
  cleanup,
  drafted,
  fireEvent,
  problem,
  renderSession,
  resetBuilderState,
  saveButton,
  state,
  waitFor,
  within,
} from "./builder-page-test-support";

describe("BuilderPage Save", () => {
  beforeEach(() => {
    resetBuilderState();
  });

  afterEach(() => {
    cleanup();
  });

  test("Save saves the session, turns it on and says what happens next", async () => {
    const view = renderSession();
    const starter = bugRepro();
    await view.findByRole("list", { name: "Pipeline graph" });

    fireEvent.click(saveButton(view));

    expect(await view.findByText("On")).toBeTruthy();
    expect(state.sessionSaves).toBe(1);
    expect(state.opens).toEqual([]);
    expect(state.drafts).toEqual([]);
    expect(saveButton(view, "Saved").disabled).toBe(true);
    const next = within(view.getByRole("group", { name: "What happens next" }));
    expect(next.getByText(starter.trigger)).toBeTruthy();
    expect(next.getByText("Post the fix proposal?")).toBeTruthy();
    expect(next.getByRole("link", { name: "Inbox" }).getAttribute("href")).toBe(
      "/alice/demo/inbox",
    );
    expect(
      next
        .getByRole("link", { name: "Open the pipeline" })
        .getAttribute("href"),
    ).toBe(
      `/alice/demo/pipelines?pipelineDefinitionId=${PIPELINE_DEFINITION_ID}`,
    );
    expect(
      next
        .getByRole("link", { name: "Open setup bug-repro" })
        .getAttribute("href"),
    ).toBe("/alice/demo/pipelines/setups/bug-repro");
    expect(
      next
        .getByRole("link", { name: "Pipelines & Automations" })
        .getAttribute("href"),
    ).toBe("/alice/demo/pipelines");
  });

  test("a session opened without a draft drafts its starter and offers Rename on a key clash", async () => {
    state.latest = null;
    state.draftResponses = [
      problem(
        409,
        "BUILDER_BUNDLE_PIPELINE_EXISTS",
        "A pipeline called bug-repro already exists. Rename this one, or edit the existing one?",
        { kind: "pipeline", key: "bug-repro" },
      ),
    ];
    const starter = bugRepro();
    const view = renderSession();

    expect(
      await view.findByText(
        "A pipeline called bug-repro already exists. Rename this one, or edit the existing one?",
      ),
    ).toBeTruthy();
    expect(state.drafts).toEqual([
      starter.bundle,
    ]);
    expect(
      within(view.getByRole("list", { name: "Pipeline graph" })).getByText(
        "quality",
      ),
    ).toBeTruthy();
    expect(view.getByRole("button", { name: "Rename" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(saveButton(view).disabled).toBe(true);
  });

  test("renaming a clashing pipeline drafts it under the new key, then Save saves it", async () => {
    state.latest = null;
    state.draftResponses = [
      problem(409, "BUILDER_BUNDLE_PIPELINE_EXISTS", "Exists", {
        kind: "pipeline",
        key: "bug-repro",
      }),
      drafted("bug-repro-2"),
    ];
    const view = renderSession();

    fireEvent.click(await view.findByRole("button", { name: "Rename" }));
    fireEvent.change(view.getByRole("textbox", { name: "New key" }), {
      target: { value: "bug-repro-2" },
    });
    fireEvent.click(
      view.getByRole("button", { name: "Rename to bug-repro-2" }),
    );

    await waitFor(() => {
      expect(saveButton(view).disabled).toBe(false);
    });
    const body = state.drafts[1] as {
      pipeline: { base: number | null; document: { key: string } };
      automation: {
        document: { rules: { next: { routes: { to: string }[] } }[] };
      };
    };
    expect(body.pipeline.base).toBeNull();
    expect(body.pipeline.document.key).toBe("bug-repro-2");
    expect(body.automation.document.rules[0]?.next.routes[0]?.to).toBe(
      "bug-repro-2",
    );
    expect(state.sessionSaves).toBe(0);

    fireEvent.click(saveButton(view));

    expect(await view.findByText("On")).toBeTruthy();
    expect(state.sessionSaves).toBe(1);
    expect(state.opens).toEqual([]);
  });

  test("a stale base on Save says who changed what, with no Rename", async () => {
    state.saveResponses = [
      problem(
        409,
        "BUILDER_BUNDLE_BASE_STALE",
        "Someone changed bug-repro since you started.",
        { kind: "pipeline", key: "bug-repro", base: 1, active: 2 },
      ),
    ];
    const view = renderSession();
    await view.findByRole("list", { name: "Pipeline graph" });

    fireEvent.click(saveButton(view));

    expect(
      await view.findByText("Someone changed bug-repro since you started."),
    ).toBeTruthy();
    expect(view.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(view.queryByText("On")).toBeNull();
    await waitFor(() => {
      expect(saveButton(view).disabled).toBe(false);
    });
  });

  test("the Key field shows the pipeline's key and Save sends the one typed", async () => {
    const view = renderSession();
    await view.findByRole("list", { name: "Pipeline graph" });
    const key = view.getByRole("textbox", { name: "Key" }) as HTMLInputElement;
    expect(key.value).toBe(bugRepro().pipeline["key"] as string);

    fireEvent.change(key, { target: { value: "triage" } });
    fireEvent.click(view.getByRole("button", { name: "Set key" }));
    fireEvent.click(saveButton(view));

    expect(await view.findByText("On")).toBeTruthy();
    expect(state.saveBodies).toEqual([{ baseKey: "triage" }]);
    expect(state.drafts).toEqual([]);
  });

  test("the Key field on a library pick's draft picks the entry again under the new key", async () => {
    state.libraryPick = {
      entryRef: "scarn/bug-repro",
      resolvedVersion: "1.0.0",
      options: {},
      baseKey: "bugs",
    };
    const view = renderSession();
    await view.findByRole("list", { name: "Pipeline graph" });
    const key = view.getByRole("textbox", { name: "Key" }) as HTMLInputElement;
    expect(key.value).toBe("bugs");

    fireEvent.change(key, { target: { value: "bugs-web" } });
    fireEvent.click(view.getByRole("button", { name: "Set key" }));

    await waitFor(() => {
      expect(state.drafts).toEqual([
        { entry: "scarn/bug-repro", options: {}, baseKey: "bugs-web" },
      ]);
    });
    await waitFor(() => {
      expect(saveButton(view).disabled).toBe(false);
    });
    fireEvent.click(saveButton(view));
    expect(await view.findByText("On")).toBeTruthy();
    expect(state.saveBodies).toEqual([{}]);
  });

  test("keys taken on Save name each owner and offer only a rename to the suggested key", async () => {
    state.saveResponses = [
      problem(409, "SETUP_KEY_TAKEN", "Saving as bug-repro would reuse keys", {
        baseKey: "bug-repro",
        clashes: [
          {
            definitionKind: "step",
            key: "bug-repro-evaluate-bug-report",
            owner: { kind: "git" },
          },
          {
            definitionKind: "pipeline",
            key: "bug-repro",
            owner: { kind: "setup", key: "bugs" },
          },
        ],
        suggestedBaseKey: "bug-repro-2",
      }),
    ];
    const view = renderSession();
    await view.findByRole("list", { name: "Pipeline graph" });

    fireEvent.click(saveButton(view));

    const taken = within(await view.findByRole("list", { name: "Taken keys" }));
    expect(
      taken.getByText("step bug-repro-evaluate-bug-report (in git)"),
    ).toBeTruthy();
    expect(taken.getByText("pipeline bug-repro (setup bugs)")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(view.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(view.queryByText("On")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "Rename to bug-repro-2" }));

    expect(
      (view.getByRole("textbox", { name: "Key" }) as HTMLInputElement).value,
    ).toBe("bug-repro-2");
    expect(view.queryByRole("list", { name: "Taken keys" })).toBeNull();
    fireEvent.click(saveButton(view));
    expect(await view.findByText("On")).toBeTruthy();
    expect(state.saveBodies).toEqual([{}, { baseKey: "bug-repro-2" }]);
  });
});
