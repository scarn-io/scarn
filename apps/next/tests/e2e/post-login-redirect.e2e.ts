import { expect, test, type Page } from "@playwright/test";
import { CliAuthPage } from "./models/pages/cli-auth-page";
import {
  OnboardingUsernamePage,
  usernameFromEmail,
} from "./models/pages/onboarding-username-page";
import { signedOut } from "./support/auth-state";

/**
 * Regression coverage for the `callbackUrl` chain across every auth guard: a
 * brand-new visitor who follows a link while signed out logs in, picks a
 * username, and lands back on the exact page they asked for — not on the
 * dashboard, which is what a bare `redirect("/login")` would produce.
 *
 * `(protected)/layout.tsx` and its onboarding redirect guard
 * `/account/settings`. `/cli-auth` sits outside the protected layout and has
 * its own username guard; it must keep the code `scarn init` printed.
 */
test.use({ storageState: signedOut });

const signInAsNewUserVia = async (
  page: Page,
  destination: string,
  emailPrefix: string,
): Promise<void> => {
  const email = `${emailPrefix}-${crypto.randomUUID()}@scarn.local`;
  const callbackQuery = `callbackUrl=${encodeURIComponent(destination)}`;

  await page.goto(destination);
  await expect(page).toHaveURL(`/login?${callbackQuery}`);

  await page
    .getByRole("form", { name: "Dev login" })
    .getByLabel("Email")
    .fill(email);
  await page.getByRole("button", { name: "Sign in as this user" }).click();
  await expect(page).toHaveURL(`/onboarding/username?${callbackQuery}`);

  const onboarding = await OnboardingUsernamePage.fromPage(page);
  await onboarding.chooseUsername(usernameFromEmail(email));

  await expect(page).toHaveURL(destination);
};

test("returns a new user to a protected page after login and onboarding", async ({
  page,
}) => {
  await signInAsNewUserVia(page, "/account/settings", "e2e-redirect");
});

test("returns a new user to /cli-auth with the code preserved", async ({
  page,
}) => {
  const userCode = "ABCD1234";
  await signInAsNewUserVia(page, CliAuthPage.path(userCode), "e2e-cli-auth");
  const cliAuth = await CliAuthPage.fromPage(page);
  await cliAuth.expectUserCode(userCode);
});
