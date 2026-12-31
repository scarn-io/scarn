import { expect, test, type Page } from "@playwright/test";
import { InvitePage } from "./models/pages/invite-page";
import { projectRoutePath } from "./models/pages/project-route";
import { createSecondUserContext } from "./support/create-logged-in-context";
import { goToPage } from "./support/go-to-page";
import { createProject, createProjectInvite } from "./support/seed";

async function openOrganizationUsage(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Open profile menu" }).click();
  await page.getByRole("menuitem", { name: "Organization usage" }).click();
  await expect(page).toHaveURL(/\/organizations\/[^/]+\/settings$/u);
  await expect(page.getByText("Push sessions", { exact: true })).toBeVisible();
  return new URL(page.url()).pathname;
}

test("the profile menu opens the viewer's own organization usage, on their pages and on someone else's project", async ({
  browser,
  page,
}) => {
  test.slow();
  const project = await createProject(page, {
    name: `Usage link ${crypto.randomUUID()}`,
    description: "Owned by the dev user.",
  });
  const projectPath = projectRoutePath(project.location);

  await page.goto("/account/settings");
  const ownerUsagePath = await openOrganizationUsage(page);
  await page.goto(projectPath);
  expect(await openOrganizationUsage(page)).toBe(ownerUsagePath);

  const { inviteUrl } = await createProjectInvite(page, project.id, {
    restriction: "any_authenticated_user",
    role: "write",
  });
  const member = await createSecondUserContext(browser);
  try {
    // A dev-login user has no organization until their first project.
    await createProject(member.page, {
      name: `Usage link member ${crypto.randomUUID()}`,
      description: "Owned by the second user.",
    });
    await (await goToPage(member.page, InvitePage, inviteUrl)).accept();
    await member.page.goto(projectPath);
    expect(await openOrganizationUsage(member.page)).not.toBe(ownerUsagePath);
  } finally {
    await member.context.close();
  }
});
