import { expect, type Page } from "@playwright/test";
import { assertPageUrl } from "./page-url";
import {
  type ProjectRouteLocation,
  parseProjectRoute,
  projectRoutePath,
} from "./project-route";
import { InviteCollaboratorDialog } from "../components/invite-collaborator-dialog";
import { ProjectNav } from "../components/project-nav";

const PROJECT_SETTINGS_URL_PATTERN = /\/[^/]+\/[^/]+\/settings(?:$|[/?#])/;

export class ProjectSettingsPage {
  readonly projectNav: ProjectNav;

  constructor(
    readonly page: Page,
    readonly location: ProjectRouteLocation,
  ) {
    this.projectNav = new ProjectNav(page, location);
  }

  static async fromPage(page: Page): Promise<ProjectSettingsPage> {
    await assertPageUrl(page, PROJECT_SETTINGS_URL_PATTERN);
    const location = parseProjectRoute(page);
    return new ProjectSettingsPage(page, location);
  }

  async goToConnections(): Promise<void> {
    await this.page.goto(`${projectRoutePath(this.location)}/settings/connections`);
  }

  async openInviteDialog(): Promise<InviteCollaboratorDialog> {
    const membersPath = `${projectRoutePath(this.location)}/settings/members`;
    if (new URL(this.page.url()).pathname !== membersPath) {
      await this.page.goto(membersPath);
    }
    const dialog = this.page.getByRole("dialog", {
      name: "Invite Collaborator",
    });
    await expect(async () => {
      await this.page
        .getByRole("button", { name: "Invite Collaborator" })
        .first()
        .click();
      await expect(dialog).toBeVisible();
    }).toPass({ timeout: 10_000 });

    return new InviteCollaboratorDialog(this.page).waitForLoaded();
  }
}
