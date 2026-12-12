import type { Locator, Page } from "@playwright/test";
import { assertPageUrl } from "./page-url";
import { ProjectNewTaskPage } from "./project-new-task-page";
import {
  type ProjectRouteLocation,
  isProjectRoutePathname,
  parseProjectRoute,
  projectRoutePath,
} from "./project-route";

const SETUP_URL_PATTERN = /^\/[^/]+\/[^/]+\/setup\/?$/;

/** A project's onboarding page, where a newly created project lands. */
export class ProjectSetupPage {
  readonly progress: Locator;

  constructor(
    readonly page: Page,
    readonly location: ProjectRouteLocation,
  ) {
    this.progress = page.getByRole("list", { name: "Setup progress" });
  }

  static async fromPage(page: Page): Promise<ProjectSetupPage> {
    await assertPageUrl(
      page,
      (url) =>
        SETUP_URL_PATTERN.test(url.pathname) &&
        isProjectRoutePathname(url.pathname),
    );
    return new ProjectSetupPage(page, parseProjectRoute(page));
  }

  /** Leaves setup for the project root's New task page. */
  async goToNewTask(): Promise<ProjectNewTaskPage> {
    await this.page.goto(projectRoutePath(this.location));
    return ProjectNewTaskPage.fromPage(this.page);
  }
}
