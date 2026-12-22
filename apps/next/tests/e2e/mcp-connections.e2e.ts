import { expect, test, type Page } from "@playwright/test";
import { DashboardPage } from "./models/pages/dashboard-page";
import { InvitePage } from "./models/pages/invite-page";
import { createSecondUserContext } from "./support/create-logged-in-context";
import { goToPage } from "./support/go-to-page";

/**
 * The project settings "MCP connections" panel: the connector catalog, one
 * row per connector, with a card for each connection.
 *
 * The connect flow needs a connection whose server is the loopback fake
 * (`packages/core/tests/connections/support/fake-mcp-oauth.ts`) and the
 * test-only `managedOAuthLoopbackOrigins` DI override letting the API reach it. The e2e
 * web server serves the API from `next start`, whose `AppContext` is built
 * once in `apps/api/src/app.ts` with no overrides, so there is no way to
 * inject the fake there without an env switch (which the plan rules out).
 * That test stays `fixme` until the harness can build the API with the fake.
 */

const SHARED_AUTHORITY_DISCLOSURE =
  "Anyone who can run steps in this project will be able to act in Notion as this account.";

const notionCard = (page: Page) =>
  page.getByRole("region", { name: "Notion connection" });

test.fixme("an admin connects Notion, confirms the candidate, then disconnects", async ({
  page,
}) => {
  test.slow();
  const dashboard = await DashboardPage.goTo(page);
  const projectPage = await dashboard.createProject({
    name: "MCP connections e2e",
    gitUrl: `https://github.com/example/mcp-connections-e2e-${crypto.randomUUID()}`,
    description: "Connects a project to the fake Notion provider.",
  });
  const settingsPage = await projectPage.projectNav.goToSettings();
  await settingsPage.goToConnections();

  await page
    .getByRole("region", { name: "Notion connector" })
    .getByRole("button", { name: "Connect Notion" })
    .click();
  const connectDialog = page.getByRole("dialog", { name: "Connect Notion" });
  await expect(connectDialog).toContainText(SHARED_AUTHORITY_DISCLOSURE);
  await connectDialog
    .getByRole("button", { name: "Continue to Notion" })
    .click();

  await page.waitForURL(/\/settings\/connections\?connection=[0-9a-f-]{36}$/u);
  const confirmCard = page.getByRole("region", {
    name: "Confirm Notion connection",
  });
  await expect(confirmCard).toContainText(SHARED_AUTHORITY_DISCLOSURE);
  await expect(confirmCard).toContainText(
    "Connected as Fake User in Fake Workspace",
  );
  await confirmCard.getByRole("button", { name: "Confirm" }).click();

  await expect(confirmCard).toBeHidden();
  await expect(page).toHaveURL(/\/settings\/connections$/u);
  await expect(notionCard(page)).toContainText("Connected");
  await expect(notionCard(page)).toContainText(
    "Connected as Fake User in Fake Workspace",
  );
  await expect(notionCard(page)).toContainText(/Reconnect by /u);

  await notionCard(page).getByRole("button", { name: "Disconnect" }).click();
  const disconnectDialog = page.getByRole("dialog", {
    name: "Disconnect Notion?",
  });
  await disconnectDialog.getByRole("button", { name: "Disconnect" }).click();
  const outcome = page.getByRole("dialog", { name: "Notion disconnected" });
  await expect(outcome).toContainText(
    "Notion accepted Scarn's request to revoke this connection's access.",
  );
  await expect(
    outcome.getByRole("link", { name: "Notion's connections settings" }),
  ).toBeVisible();
  await outcome.getByRole("button", { name: "Done" }).click();
  await expect(notionCard(page)).toContainText("Not connected");
});

test("an admin sees the connector catalog and Notion's connect dialog", async ({
  page,
}) => {
  test.slow();
  const dashboard = await DashboardPage.goTo(page);
  const projectPage = await dashboard.createProject({
    name: "MCP connector catalog e2e",
    gitUrl: `https://github.com/example/mcp-connector-catalog-e2e-${crypto.randomUUID()}`,
    description: "Lists the connector catalog in project settings.",
  });
  const settingsPage = await projectPage.projectNav.goToSettings();
  await settingsPage.goToConnections();

  await page.getByRole("link", { name: "Add connection" }).click();
  const picker = page.getByRole("dialog", { name: "Add connection to project" });
  const datadog = picker.getByRole("button", { name: /Datadog Tools/u });
  await expect(datadog).not.toContainText("Coming soon");
  await datadog.click();
  const datadogDialog = page.getByRole("dialog", { name: "Connect Datadog" });
  await datadogDialog.getByRole("button", { name: "Personal or service access token", exact: true }).click();
  await expect(
    datadogDialog.getByRole("combobox", { name: "Datadog site" }),
  ).toHaveText("US1");
  await expect(datadogDialog).toContainText("Access token");
  await expect(
    datadogDialog.getByLabel("Access token secret name"),
  ).toHaveValue("DD_ACCESS_TOKEN");
  await expect(
    datadogDialog.getByRole("button", { name: "Save connection" }),
  ).toBeDisabled();
  await datadogDialog.getByRole("button", { name: "Back", exact: true }).click();

  const playwright = picker.getByRole("button", { name: /Playwright Tools/u });
  await expect(playwright).toContainText("Not available on this server");
  await expect(playwright).toBeDisabled();

  await picker.getByRole("button", { name: /Notion Tools/u }).click();
  const notionDialog = page.getByRole("dialog", { name: "Connect Notion" });
  await expect(notionDialog).toContainText(SHARED_AUTHORITY_DISCLOSURE);
  await expect(
    notionDialog.getByRole("button", { name: "Connect", exact: true }),
  ).toBeEnabled();
});

test("a member without settings:write sees Connections read-only", async ({
  browser,
  page,
}) => {
  test.slow();
  const dashboard = await DashboardPage.goTo(page);
  const projectPage = await dashboard.createProject({
    name: "MCP connections read-only e2e",
    gitUrl: `https://github.com/example/mcp-connections-readonly-e2e-${crypto.randomUUID()}`,
    description: "A writer sees the connections panel without actions.",
  });
  const settingsPage = await projectPage.projectNav.goToSettings();
  await settingsPage.goToConnections();
  await expect(
    page.getByRole("link", { name: "Add connection" }),
  ).toBeVisible();
  const inviteUrl = await (
    await (
      await settingsPage.openInviteDialog()
    ).createUnrestrictedInvite({ role: "write" })
  ).getInviteUrl();

  const writer = await createSecondUserContext(browser);
  const invitePage = await goToPage(writer.page, InvitePage, inviteUrl);
  const writerProject = await invitePage.accept();
  const writerSettings = await writerProject.goToSettings();
  await writerSettings.goToConnections();

  await expect(
    writer.page.getByText("Nothing connected yet. A project member with settings access can add a connection."),
  ).toBeVisible();
  await expect(
    writer.page.getByRole("link", { name: "Add connection" }),
  ).toHaveCount(0);
  await writer.page.goto(`${writer.page.url()}?service=notion`);
  const writerNotion = writer.page.getByRole("dialog", { name: "Notion" });
  await expect(writerNotion).toBeVisible();
  await expect(writerNotion.getByRole("button", { name: /Connect|Disconnect|Reconnect/u })).toHaveCount(0);

  await writer.context.close();
});
