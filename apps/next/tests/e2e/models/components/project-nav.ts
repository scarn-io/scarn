import type { Locator, Page } from "@playwright/test";
import {
  projectRoutePath,
  type ProjectRouteLocation,
} from "../pages/project-route";
import { ProjectSettingsPage } from "../pages/project-settings-page";
import { ProjectWorkItemsPage } from "../pages/project-work-items-page";

/** The project's links in the app sidebar (Settings sits in its footer). */
export class ProjectNav {
  constructor(
    readonly page: Page,
    readonly location: ProjectRouteLocation,
  ) {}

  private link(name: string): Locator {
    return this.page
      .getByRole("navigation", { name: "Main", exact: true })
      .getByRole("link", { name, exact: true });
  }

  async goToSettings(): Promise<ProjectSettingsPage> {
    await this.link("Settings").click();
    return ProjectSettingsPage.fromPage(this.page);
  }

  /** Opens Runs (pipeline runs and Tasks) and waits for its URL. */
  async goToRuns(): Promise<void> {
    const runsPath = `${projectRoutePath(this.location)}/runs`;
    await this.link("Runs").click();
    await this.page.waitForURL((url) => url.pathname === runsPath);
  }

  async goToWorkItems(): Promise<ProjectWorkItemsPage> {
    await this.link("Work Items").click();
    return ProjectWorkItemsPage.fromPage(this.page);
  }
}
