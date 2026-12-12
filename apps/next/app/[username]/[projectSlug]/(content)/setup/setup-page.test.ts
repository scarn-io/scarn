/**
 * The setup page: a member gets the onboarding milestones for the project,
 * a non-member goes to Work Items, and an unknown project 404s.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";

class RedirectSignal extends Error {
  constructor(readonly href: string) {
    super(`redirect ${href}`);
  }
}
class NotFoundSignal extends Error {}

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";
const state = {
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
  loadProjectViewer: () =>
    Promise.resolve({
      session: null,
      resolution:
        state.status === "ok"
          ? { status: "ok", project: { id: projectId, slug: "demo-app" } }
          : { status: "not-found" },
      isMember: state.isMember,
    }),
}));

const { default: ProjectSetupPage } = await import("./page");
const { ProjectSetup } = await import("@/components/setup/project-setup");

const renderSetup = () =>
  ProjectSetupPage({
    params: Promise.resolve({ username: "alice", projectSlug: "demo-app" }),
  });

const thrownBy = async (render: () => Promise<unknown>): Promise<unknown> => {
  try {
    await render();
  } catch (error) {
    return error;
  }
  throw new Error("page did not throw");
};

describe("project setup page", () => {
  beforeEach(() => {
    state.isMember = true;
    state.status = "ok";
  });

  test("gives a member the setup milestones for the project", async () => {
    const page = (await renderSetup()) as {
      props: { children: { type: unknown; props: Record<string, string> }[] };
    };
    const setup = page.props.children.find((c) => c.type === ProjectSetup);
    expect(setup?.props).toEqual({
      projectId,
      username: "alice",
      projectSlug: "demo-app",
    });
  });

  test("sends a non-member to Work Items", async () => {
    state.isMember = false;
    const error = await thrownBy(renderSetup);
    expect(error).toBeInstanceOf(RedirectSignal);
    expect((error as RedirectSignal).href).toBe("/alice/demo-app/work-items");
  });

  test("404s when the project didn't resolve", async () => {
    state.status = "not-found";
    expect(await thrownBy(renderSetup)).toBeInstanceOf(NotFoundSignal);
  });
});
