/**
 * The onboarding page body: it shows the next command while the viewer's
 * machine isn't ready, and replaces itself with the pipeline builder once
 * one of their machines is online with an AI provider.
 */
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom({ url: "https://app.scarn.io/" });
Object.defineProperty(dom.window.document, "hidden", {
  configurable: true,
  get: () => false,
});

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";

const state = {
  replaced: [] as string[],
  mine: [] as Record<string, unknown>[],
  fail: false,
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      state.replaced.push(href);
    },
    refresh: () => {},
  }),
  usePathname: () => "/alice/demo/setup",
  useSearchParams: () => new URLSearchParams(),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        "setup-status": {
          get: () =>
            Promise.resolve(
              state.fail
                ? { data: null, error: { status: 500, value: {} } }
                : {
                    data: {
                      project: { createdAt: null, origin: null },
                      presence: state.mine.length > 0 ? "online" : "offline",
                      mine: state.mine,
                      others: { online: 0 },
                      firstPipelinePublished: false,
                    },
                    error: null,
                  },
            ),
        },
      }),
    },
  }),
}));

const { act, cleanup, render, waitFor } =
  await import("@testing-library/react");
const { ProjectSetup } = await import("./project-setup");

const renderSetup = async () => {
  const view = render(
    <ProjectSetup projectId={projectId} username="alice" projectSlug="demo" />,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
};

beforeEach(() => {
  state.replaced = [];
  state.mine = [];
  state.fail = false;
});

afterEach(() => {
  cleanup();
});

test("with no machine it shows scarn init and stays put", async () => {
  const view = await renderSetup();

  await waitFor(() => {
    expect(
      view.getByText("Worker online · waiting for your terminal"),
    ).toBeTruthy();
  });
  expect(
    view.getByRole("button", { name: "Copy command: scarn init" }),
  ).toBeTruthy();
  expect(state.replaced).toEqual([]);
});

test("a failed read hedges instead of saying offline", async () => {
  state.fail = true;
  const view = await renderSetup();

  await waitFor(() => {
    expect(
      view.getByText("Worker online · can't see your machines right now"),
    ).toBeTruthy();
  });
  expect(view.queryByText(/offline/)).toBeNull();
});

test("an own machine online with a provider goes to the builder", async () => {
  state.mine = [
    {
      machineId: "m1",
      name: "alice-mbp",
      online: true,
      providers: { ids: ["anthropic"], defaultModel: null },
    },
  ];
  await renderSetup();

  await waitFor(() => {
    expect(state.replaced).toEqual(["/alice/demo/pipelines/new?welcome=1"]);
  });
});
