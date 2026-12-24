import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, render, within } from "@testing-library/react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import {
  basePath,
  environment,
  pipelinesPath,
  visibleText as cellText,
} from "./environments-test-support";

const { EnvironmentsPage, ENVIRONMENTS_GUIDE_URL } =
  await import("./environments-page");

describe("EnvironmentsPage", () => {
  beforeEach(() => {
    installDom({ url: "https://app.scarn.io/", pretendToBeVisual: true });
  });

  afterEach(() => {
    cleanup();
  });

  test("lists each environment with its runtime, steps and stats", () => {
    const view = render(
      <EnvironmentsPage
        basePath={basePath}
        pipelinesPath={pipelinesPath}
        environments={[
          environment(),
          environment({
            id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa904"),
            name: "ci-image",
            description: null,
            content: { runtime: { kind: "image", ref: "ghcr.io/acme/ci:1" } },
            assignedTo: [],
            stats: {
              runningNow: 0,
              runs7d: 0,
              p50StartMs: null,
              startSamples: 0,
            },
          }),
        ]}
      />,
    );

    const table = view.getByRole("table", { name: "Environments" });
    const headers = within(table).getAllByRole("columnheader").map(cellText);
    expect(headers).toEqual([
      "Name",
      "Runtime",
      "Assigned steps",
      "Running now",
      "Runs (7d)",
      "p50 start",
    ]);

    const [, reviewRow, imageRow] = within(table).getAllByRole("row");
    if (!reviewRow || !imageRow) throw new Error("expected two rows");
    const reviewCells = within(reviewRow).getAllByRole("cell").map(cellText);
    expect(reviewCells[0]).toContain("review");
    expect(reviewCells[0]).toContain("Shared review tools");
    expect(reviewCells.slice(1)).toEqual([
      "Managedbun1",
      "2 steps",
      "2 running",
      "41",
      "1m 05s",
    ]);

    const imageCells = within(imageRow).getAllByRole("cell").map(cellText);
    expect(imageCells.slice(1)).toEqual([
      "Imageghcr.io/acme/ci:1",
      "0 steps",
      "None",
      "0",
      "—",
    ]);

    expect(view.getByText("2 environments · 2 running now")).toBeTruthy();
  });

  test("links each row to its details by name", () => {
    const view = render(
      <EnvironmentsPage
        basePath={basePath}
        pipelinesPath={pipelinesPath}
        environments={[environment()]}
        selectedName="review"
      />,
    );

    const link = view.getByRole("link", { name: "review", hidden: true });
    expect(link.getAttribute("href")).toBe(`${basePath}?environment=review`);
    expect(link.getAttribute("aria-current")).toBe("true");
  });

  test("shows a defineEnvironment snippet and the guide when there are none", () => {
    const view = render(
      <EnvironmentsPage
        basePath={basePath}
        pipelinesPath={pipelinesPath}
        environments={[]}
      />,
    );

    expect(view.getByText("No environments yet")).toBeTruthy();
    expect(view.queryByRole("table")).toBeNull();
    expect(view.container.querySelector("pre")?.textContent).toContain(
      "defineEnvironment({",
    );
    expect(
      view
        .getByRole("link", { name: "Environments guide" })
        .getAttribute("href"),
    ).toBe(ENVIRONMENTS_GUIDE_URL);
  });

  test("says so when the list couldn't load", () => {
    const view = render(
      <EnvironmentsPage
        basePath={basePath}
        pipelinesPath={pipelinesPath}
        environments={[]}
        loadFailed
      />,
    );

    expect(view.getByText("Couldn't load environments.")).toBeTruthy();
    expect(view.queryByText("No environments yet")).toBeNull();
  });
});
