import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";
import {
  basePath,
  environment,
  pipelinesPath,
  REVIEW_PIPELINE_ID,
  routerPushes,
  visibleText,
} from "./environments-test-support";

const { EnvironmentsPage } = await import("./environments-page");

const withVars = environment({
  content: {
    runtime: { kind: "image", ref: "ghcr.io/acme/ci:1" },
    vars: [
      {
        name: "LOG_LEVEL",
        source: "value",
        value: "debug",
        secret: false,
        applies: "agent",
      },
      {
        name: "HOME_DIR",
        source: "inherit",
        from: "HOME_DIR",
        secret: false,
        optional: false,
        applies: "agent",
      },
      {
        name: "SERVICE_TOKEN",
        source: "inherit",
        from: "SERVICE_TOKEN",
        secret: true,
        optional: false,
        applies: "agent",
      },
      {
        name: "GH_TOKEN",
        source: "secret",
        secretName: "github-token",
        applies: "agent",
      },
    ],
  },
});

const renderPage = (selectedName: string | null) =>
  render(
    <EnvironmentsPage
      basePath={basePath}
      pipelinesPath={pipelinesPath}
      environments={[withVars]}
      selectedName={selectedName}
    />,
  );

const section = (name: string) =>
  within(document.body).getByRole("region", { name: new RegExp(`^${name}`) });

describe("EnvironmentDrawer", () => {
  beforeEach(() => {
    installDom({ url: "https://app.scarn.io/", pretendToBeVisual: true });
    routerPushes.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  test("opens for the selected environment with its spec", () => {
    renderPage("review");
    const drawer = within(document.body).getByRole("presentation");

    expect(within(drawer).getByText("review")).toBeTruthy();
    expect(visibleText(drawer)).toContain("v3 pushed by alice");

    expect(visibleText(section("Runtime"))).toBe(
      "RuntimeImageghcr.io/acme/ci:1",
    );

    const vars = visibleText(section("Variables"));
    expect(vars).toContain("LOG_LEVELdebug");
    expect(vars).toContain("HOME_DIRfrom worker");
    expect(vars).toContain("SERVICE_TOKENsecret · from worker");
    expect(vars).toContain("GH_TOKENgithub-tokenScarn secret (deprecated)");

    const steps = section("Assigned steps");
    expect(
      within(steps).getByRole("link", { name: "Review" }).getAttribute("href"),
    ).toBe(`${pipelinesPath}?pipelineDefinitionId=${REVIEW_PIPELINE_ID}`);
    expect(visibleText(steps)).toContain("Not in an active pipeline");
  });

  test("shows the defineEnvironment code on the Code tab", () => {
    renderPage("review");
    const drawer = within(document.body).getByRole("presentation");

    fireEvent.click(within(drawer).getByRole("tab", { name: "Code" }));

    const code = drawer.querySelector("pre")?.textContent ?? "";
    expect(code).toContain("export const review = defineEnvironment({");
    expect(code).toContain('runtime: Runtime.image("ghcr.io/acme/ci:1"),');
    expect(code).toContain("SERVICE_TOKEN: Env.inherit({ secret: true }),");
    expect(code).toContain('GH_TOKEN: Env.secret("github-token"),');
  });

  test("closing navigates back to the list", () => {
    renderPage("review");

    fireEvent.click(
      within(document.body).getByRole("button", { name: "Close" }),
    );

    expect(routerPushes).toEqual([[basePath, { scroll: false }]]);
  });

  test("shows no drawer without a selection or for an unknown name", () => {
    const view = renderPage(null);
    expect(within(document.body).queryByRole("presentation")).toBeNull();

    view.rerender(
      <EnvironmentsPage
        basePath={basePath}
        pipelinesPath={pipelinesPath}
        environments={[withVars]}
        selectedName="missing"
      />,
    );
    expect(within(document.body).queryByRole("presentation")).toBeNull();
    expect(within(document.body).queryByRole("tab")).toBeNull();
  });
});
