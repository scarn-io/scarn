import { expect, test } from "@playwright/test";
import { ProjectWorkItemsPage } from "./models/pages/project-work-items-page";
import { projectRoutePath } from "./models/pages/project-route";
import { goToPage } from "./support/go-to-page";
import { seedPendingCommentDraft } from "./support/seed-pending-comment-draft";
import { createProject, createWorkItem } from "./support/seed";

test("filters and badges work items by a pending agent-drafted comment", async ({
  page,
}) => {
  test.slow();
  const project = await createProject(page, {
    name: "Awaiting approval filter e2e",
    description: "Covers the awaiting-approval filter and badge.",
  });
  const workItemsPath = `${projectRoutePath(project.location)}/work-items`;

  // Two items: one that will get a pending draft, one that never does — the
  // filter and the badge both have to tell them apart.
  const flagged = await createWorkItem(page, {
    projectId: project.id,
    title: "Retry logic drops the last job",
    description: "The retry backoff never terminates.",
  });
  await createWorkItem(page, {
    projectId: project.id,
    title: "Unrelated housekeeping item",
    description: "Nothing pending here.",
  });

  await seedPendingCommentDraft(page, {
    projectId: project.id,
    workItemId: flagged.id,
    body: "Draft comment awaiting approval for the e2e suite",
  });

  const workItems = await goToPage(page, ProjectWorkItemsPage, workItemsPath);

  // The badge renders on the default, unfiltered view (decision 6/15) — no
  // filter has to be active for the queue to be visible.
  await expect(
    workItems.awaitingApprovalBadge("Retry logic drops the last job"),
  ).toBeVisible();
  await expect(
    workItems.awaitingApprovalBadge("Unrelated housekeeping item"),
  ).toBeHidden();

  await workItems.awaitingApprovalButton.click();
  await workItems.awaitingApprovalMenuItem.click();
  await workItems.expectQueryParam("awaitingApproval", "true");
  await expect(workItems.chip("awaiting approval")).toBeVisible();
  await expect(
    workItems.page
      .getByRole("main")
      .getByText("Retry logic drops the last job"),
  ).toBeVisible();
  await expect(
    workItems.page.getByRole("main").getByText("Unrelated housekeeping item"),
  ).toBeHidden();

  await workItems.removeChipButton("awaiting approval").click();
  await workItems.expectNoQueryParam("awaitingApproval");
  await expect(
    workItems.page.getByRole("main").getByText("Unrelated housekeeping item"),
  ).toBeVisible();
});
