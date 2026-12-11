import { test, type Page } from "@playwright/test";
import { InvitePage } from "./models/pages/invite-page";
import { secondUser } from "./support/auth-state";
import { createSecondUserContext } from "./support/create-logged-in-context";
import { goToPage } from "./support/go-to-page";
import { createProject, createProjectInvite } from "./support/seed";

/**
 * What the invite page shows an invitee who is already signed in. The dev
 * user owns each project and creates its invite through the API; the second
 * user opens it. Which invites a user may accept is covered in core
 * (`project-invite.accept.test.ts`); these only check the page.
 */
const createOwnedProject = async (page: Page, name: string) =>
  await createProject(page, { name, description: "Covers the invite page." });

test("a signed-in invitee accepts an invite sent to their email", async ({
  browser,
  page,
}, testInfo) => {
  const project = await createOwnedProject(page, "Invite existing account e2e");
  const { inviteUrl } = await createProjectInvite(page, project.id, {
    restriction: "specific_email",
    email: secondUser.email,
    role: "write",
  });

  const invitee = await createSecondUserContext(browser, {
    harFileName: "invitee-api.har.zip",
    testInfo,
  });
  const invitePage = await goToPage(invitee.page, InvitePage, inviteUrl);
  await invitePage.expectAcceptVisible();
  await invitePage.accept();
  const acceptedInvitePage = await goToPage(
    invitee.page,
    InvitePage,
    inviteUrl,
  );
  await acceptedInvitePage.expectAlreadyAccepted();

  await invitee.context.close();
});

test("the first signed-in user claims a single-use link; it then reads as accepted", async ({
  browser,
  page,
}, testInfo) => {
  const project = await createOwnedProject(page, "Invite unrestricted e2e");
  const { inviteUrl } = await createProjectInvite(page, project.id, {
    restriction: "any_authenticated_user",
    role: "write",
  });

  const claimer = await createSecondUserContext(browser, {
    harFileName: "invitee-unrestricted-api.har.zip",
    testInfo,
  });
  const claimerInvitePage = await goToPage(claimer.page, InvitePage, inviteUrl);
  await claimerInvitePage.expectSingleUseClaimMessage();
  await claimerInvitePage.accept();
  await claimer.context.close();

  const laterVisit = await goToPage(page, InvitePage, inviteUrl);
  await laterVisit.expectAlreadyAccepted();
});

test("a different signed-in user is told the invite was sent to someone else", async ({
  browser,
  page,
}) => {
  const project = await createOwnedProject(page, "Invite wrong user e2e");
  const { inviteUrl } = await createProjectInvite(page, project.id, {
    restriction: "specific_email",
    email: `intended-${crypto.randomUUID()}@scarn.local`,
    role: "write",
  });

  const wrongUser = await createSecondUserContext(browser);
  const invitePage = await goToPage(wrongUser.page, InvitePage, inviteUrl);
  await invitePage.expectAcceptVisible();
  await invitePage.submitAccept();
  await invitePage.expectWrongAccountWarning();

  await wrongUser.context.close();
});
