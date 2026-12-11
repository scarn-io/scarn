import { test as setup } from "@playwright/test";
import { LoginPage } from "./models/pages/login-page";
import { devUser, secondUser } from "./support/auth-state";
import { goToPage } from "./support/go-to-page";

for (const user of [devUser, secondUser]) {
  setup(`sign in as ${user.email}`, async ({ page }) => {
    const loginPage = await goToPage(page, LoginPage, LoginPage.path());
    await loginPage.signInAsDevUser(user.email);
    await page.context().storageState({ path: user.storageStatePath });
  });
}
