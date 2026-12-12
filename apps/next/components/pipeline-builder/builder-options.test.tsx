/**
 * A library pick's options form in the chat column: built from the entry's
 * options schema and prefilled from the pick, applying posts the pick again
 * with the new options and redraws the graph; refused options show their
 * issues. Entries without options show no form.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  bugRepro,
  cleanup,
  draftOf,
  fireEvent,
  problem,
  renderSession,
  resetBuilderState,
  state,
  waitFor,
  within,
} from "./builder-page-test-support";

const OPTIONS_SCHEMA = {
  type: "object",
  properties: {
    site: { type: "string", title: "Site" },
    dryRun: { type: "boolean", title: "Dry run" },
  },
  required: ["site"],
};

function withOptions(): void {
  state.library = state.library.map((entry) =>
    entry.ref === "scarn/bug-repro"
      ? { ...entry, optionsSchema: OPTIONS_SCHEMA }
      : entry,
  );
  state.libraryPick = {
    entryRef: "scarn/bug-repro",
    resolvedVersion: "1.0.0",
    options: { site: "acme", dryRun: false },
    baseKey: "bugs",
  };
}

describe("BuilderPage library options", () => {
  beforeEach(() => {
    resetBuilderState();
  });

  afterEach(() => {
    cleanup();
  });

  test("a pick whose entry has no options shows no form", async () => {
    state.libraryPick = {
      entryRef: "scarn/bug-repro",
      resolvedVersion: "1.0.0",
      options: {},
      baseKey: "bugs",
    };
    const view = renderSession();
    await view.findByRole("list", { name: "Pipeline graph" });

    expect(view.queryByRole("form", { name: "Options" })).toBeNull();
  });

  test("applying options posts the pick again and redraws the graph", async () => {
    withOptions();
    const pipeline = structuredClone(bugRepro().pipeline);
    const nodes = pipeline["nodes"] as Record<string, unknown>;
    nodes["notify"] = { ...(nodes[Object.keys(nodes)[0] ?? ""] as object) };
    state.onDraft = (body) => {
      state.latest = { ...draftOf(bugRepro()), pipeline };
      state.draft = { ...state.draft, number: 2 };
      state.libraryPick = {
        entryRef: "scarn/bug-repro",
        resolvedVersion: "1.0.0",
        options: body["options"] as Record<string, unknown>,
        baseKey: "bugs",
      };
    };
    const view = renderSession();
    const form = within(await view.findByRole("form", { name: "Options" }));
    const site = form.getByRole("textbox", { name: /Site/ });
    expect(site).toHaveProperty("value", "acme");

    fireEvent.change(site, { target: { value: "acme-web" } });
    fireEvent.click(form.getByRole("checkbox", { name: "Dry run" }));
    fireEvent.click(form.getByRole("button", { name: "Apply options" }));

    await waitFor(() => {
      expect(state.drafts).toEqual([
        {
          entry: "scarn/bug-repro",
          options: { site: "acme-web", dryRun: true },
          baseKey: "bugs",
        },
      ]);
    });
    expect(await view.findByTestId("node-notify")).toBeTruthy();
  });

  test("refused options show the server's issues", async () => {
    withOptions();
    state.draftResponses.push(
      problem(422, "LIBRARY_OPTIONS_INVALID", "Invalid options", {
        issues: [
          { path: "site", message: "Unknown site" },
          { path: "", message: "Build failed" },
        ],
      }),
    );
    const view = renderSession();
    const form = within(await view.findByRole("form", { name: "Options" }));

    fireEvent.click(form.getByRole("button", { name: "Apply options" }));

    expect(await form.findByText("Unknown site")).toBeTruthy();
    expect(form.getByText("Build failed")).toBeTruthy();
  });
});
