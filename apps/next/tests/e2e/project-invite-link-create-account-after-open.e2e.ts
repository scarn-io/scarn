import { expect, test } from "@playwright/test";
import { InvitePage } from "./models/pages/invite-page";
import { DashboardPage } from "./models/pages/dashboard-page";
import { signedOut } from "./support/auth-state";
import { goToPage } from "./support/go-to-page";

test("accepts an invite link when the invitee creates an account after opening the link", async ({
  browser,
  page,
}) => {
  test.slow();
  const inviteeEmail = `new-invitee-${crypto.randomUUID()}@scarn.local`;

  const ownerDashboard = await DashboardPage.goTo(page);
  const projectPage = await ownerDashboard.createProject({
    name: "Invite flow create account after open e2e",
    gitUrl: `https://github.com/example/invite-flow-create-account-after-open-e2e-${crypto.randomUUID()}`,
    description: "Covers invite flow when invitee signs up after opening link.",
  });
  const settingsPage = await projectPage.projectNav.goToSettings();
  const successPanel = await (
    await settingsPage.openInviteDialog()
  ).createRestrictedInvite({
    email: inviteeEmail,
    role: "write",
  });
  const inviteUrl = await successPanel.getInviteUrl();
  expect(inviteUrl).toContain("/invite/");

  const inviteeContext = await browser.newContext({ storageState: signedOut });
  const inviteePage = await inviteeContext.newPage();
  const invitePage = await goToPage(inviteePage, InvitePage, inviteUrl);
  const inviteLoginPage = await invitePage.clickSignInToAccept();
  const returnedInvitePage =
    await inviteLoginPage.signInAsDevUserAndReturnToInvite(inviteeEmail);
  await returnedInvitePage.expectAcceptVisible();
  await returnedInvitePage.accept();
  const acceptedInvitePage = await goToPage(inviteePage, InvitePage, inviteUrl);
  await acceptedInvitePage.expectAlreadyAccepted();

  await inviteeContext.close();
});
