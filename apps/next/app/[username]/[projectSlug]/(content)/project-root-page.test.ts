/**
 * The project root: the demo project goes to its tour, a non-member to Work
 * Items, and a member gets the New task page from the layout's cached
 * resolution.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  DEMO_ACCOUNT_USERNAME,
  DEMO_PROJECT_SLUG,
} from "@scarn/core/demo-project/demo-account";

class RedirectSignal extends Error {
  constructor(readonly href: string) {
    super(`redirect ${href}`);
  }
}
class NotFoundSignal extends Error {}

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";
const state = {
  viewerLoads: 0,
  isMember: true,
  status: "ok" as "ok" | "not-found",
};

void mock.module("next/navigation", () => ({
  redirect: (href: string) => {
    throw new RedirectSignal(href);
  },
  notFound: () => {
    throw new NotFoundSignal("notFound");
  },
  useRouter: () => ({}),
  usePathname: () => "",
  useSearchParams: () => new URLSearchParams(),
}));

void mock.module("@/app/[username]/[projectSlug]/_lib/project-viewer", () => ({
  loadProjectViewer: () => {
    state.viewerLoads += 1;
    return Promise.resolve({
      session: null,
      resolution:
        state.status === "ok"
          ? { status: "ok", project: { id: projectId } }
          : { status: "not-found" },
      isMember: state.isMember,
    });
  },
}));

const { default: ProjectRootPage } = await import("./page");
const { NewTaskHome } = await import("@/components/new-task/new-task-home");

const renderRoot = (username = "alice", projectSlug = "demo-app") =>
  ProjectRootPage({ params: Promise.resolve({ username, projectSlug }) });

const redirectOf = async (render: () => Promise<unknown>): Promise<string> => {
  try {
    await render();
  } catch (error) {
    if (error instanceof RedirectSignal) return error.href;
    throw error;
  }
  throw new Error("page did not redirect");
};

describe("project root page", () => {
  beforeEach(() => {
    state.viewerLoads = 0;
    state.isMember = true;
    state.status = "ok";
  });

  test("gives a member the New task page", async () => {
    const page = (await renderRoot()) as {
      type: unknown;
      props: { projectId: string };
    };
    expect(page.type).toBe(NewTaskHome);
    expect(page.props.projectId).toBe(projectId);
    expect(state.viewerLoads).toBe(1);
  });

  test("sends a non-member to Work Items", async () => {
    state.isMember = false;
    expect(await redirectOf(() => renderRoot())).toBe(
      "/alice/demo-app/work-items",
    );
  });

  test("sends the demo project to its tour without resolving the viewer", async () => {
    expect(
      await redirectOf(() =>
        renderRoot(DEMO_ACCOUNT_USERNAME, DEMO_PROJECT_SLUG),
      ),
    ).toBe(`/${DEMO_ACCOUNT_USERNAME}/${DEMO_PROJECT_SLUG}/tour`);
    expect(state.viewerLoads).toBe(0);
  });

  test("404s when the project didn't resolve", async () => {
    state.status = "not-found";
    let notFound = false;
    try {
      await renderRoot();
    } catch (error) {
      notFound = error instanceof NotFoundSignal;
    }
    expect(notFound).toBe(true);
  });
});
