import type { Locator, Page } from "@playwright/test";
import { ProjectNav } from "../components/project-nav";
import { assertPageUrl } from "./page-url";
import {
  type ProjectRouteLocation,
  isProjectRoutePathname,
  parseProjectRoute,
  projectRoutePath,
} from "./project-route";

const PROJECT_ROOT_URL_PATTERN = /^\/[^/]+\/[^/]+\/?$/;

/** A project's root for a member: the New task composer. */
export class ProjectNewTaskPage {
  readonly projectNav: ProjectNav;
  readonly taskInput: Locator;
  readonly startButton: Locator;

  constructor(
    readonly page: Page,
    readonly location: ProjectRouteLocation,
  ) {
    this.projectNav = new ProjectNav(page, location);
    this.taskInput = page.getByLabel("Describe the task");
    this.startButton = page.getByRole("button", { name: "Start task" });
  }

  static path(location: ProjectRouteLocation): string {
    return projectRoutePath(location);
  }

  static async fromPage(page: Page): Promise<ProjectNewTaskPage> {
    await assertPageUrl(
      page,
      (url) =>
        PROJECT_ROOT_URL_PATTERN.test(url.pathname) &&
        isProjectRoutePathname(url.pathname) &&
        url.pathname !== "/projects/new",
    );
    return new ProjectNewTaskPage(page, parseProjectRoute(page));
  }

  /** Types `description` and starts the Task; the page then moves to the Task. */
  async startTask(description: string): Promise<void> {
    await this.taskInput.fill(description);
    await this.startButton.click();
  }
}
