import { expect, test } from "@playwright/test";
import { DashboardPage } from "./models/pages/dashboard-page";
import { projectRoutePath } from "./models/pages/project-route";

/**
 * A member starts a Task about the project from the New task page at the
 * project root (a new project lands on setup first), and deletes it. No
 * worker runs here, so its conversation stays queued with its commit
 * unresolved.
 */
test("a member starts a Task about the project, sees it queued, then deletes it", async ({
  page,
}) => {
  test.slow();
  const question = `Where is checkout handled? ${crypto.randomUUID()}`;
  const dashboard = await DashboardPage.goTo(page);
  const project = await dashboard.createProject({
    name: "Repo conversations e2e",
    description: "Ask about the repo",
    gitUrl: `https://github.com/example/repo-conversations-e2e-${crypto.randomUUID()}`,
  });
  const runsPath = `${projectRoutePath(project.location)}/runs`;
  const tasksUrl = `${runsPath}?whatRan=task`;

  await project.startTask(question);

  await page.waitForURL(new RegExp(`${runsPath}/tasks/[0-9a-f-]{36}$`, "u"));
  const taskPath = new URL(page.url()).pathname;
  await expect(page.getByTestId("task-transcript-scroll")).toContainText(
    question,
  );
  const sidebar = page.getByRole("complementary", { name: "Task" });
  await expect(sidebar.getByText("Queued", { exact: true })).toBeVisible();
  await expect(
    sidebar.getByText(/Resolved when execution starts/u),
  ).toBeVisible();

  await page.goto(tasksUrl);
  const row = page.getByRole("main").getByRole("link", { name: question });
  await expect(row).toBeVisible();

  await page.goto(taskPath);
  await page
    .getByRole("complementary", { name: "Task" })
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Deleted conversations can't be recovered.",
  );
  await dialog.getByRole("button", { name: "Delete conversation" }).click();

  await expect(page).toHaveURL((url) => url.pathname === runsPath);
  await expect(page.getByText(question)).toHaveCount(0);
});
