import { expect, test, type Page } from "@playwright/test";
import { projectRoutePath } from "./models/pages/project-route";
import {
  createProject,
  createWorkItem,
  type SeededProject,
} from "./support/seed";

const send = async <T>(
  page: Page,
  path: string,
  data: Record<string, unknown>,
): Promise<T> => {
  const response = await page.request.post(`/api${path}`, { data });
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
};

/**
 * One finished Task run outside any pipeline run, with `output` stored as its
 * artifact the way a worker stores it, so it shows under `/runs/Other`.
 */
const seedRunOutput = async (
  page: Page,
  project: SeededProject,
  output: { path: string; contentType: string; text: string },
): Promise<void> => {
  const projectId = project.id;
  const { id: workItemId } = await createWorkItem(page, {
    projectId,
    title: "Write a summary",
    description: "A run with one output.",
  });
  const step = await send<{ id: string }>(page, "/step-definitions", {
    projectId,
    key: `summarize_${crypto.randomUUID().replaceAll("-", "")}`,
    name: "Summarize",
    description: "Summarize",
    version: 1,
    kind: "user_defined",
    prompt: "Write a summary.",
    inputSchemaJson: { type: "object" },
    resultSchemaJson: { type: "object" },
    status: "active",
    repo: { mode: "readOnly" },
  });
  const created = await send<{ run: { id: string } }>(page, "/tasks", {
    projectId,
    workItemId,
    stepDefinitionId: step.id,
    stepDefinitionVersion: 1,
    inputJson: null,
  });
  const claims = await send<
    Array<{ task: { id: string }; claimToken: string }>
  >(page, "/task-runs/claims", {
    projectId,
    workItemId,
    workerId: `project-files-e2e-${crypto.randomUUID()}`,
    batchSize: 1,
    leaseDurationSeconds: 120,
  });
  const claim = claims.find((each) => each.task.id === created.run.id);
  if (!claim) throw new Error(`Expected worker claim for ${created.run.id}`);
  const runId = created.run.id;
  const { claimToken } = claim;
  const bytes = Buffer.from(output.text);
  const upload = await send<{ uploadUrl: string; objectKey: string }>(
    page,
    `/task-runs/${runId}/artifact-upload-url`,
    {
      claimToken,
      relativeStorePath: output.path,
      contentType: output.contentType,
      sizeBytes: bytes.length,
    },
  );
  const put = await page.request.put(upload.uploadUrl, {
    data: bytes,
    headers: { "content-type": output.contentType },
  });
  expect(put.ok(), `PUT ${output.path}`).toBe(true);
  await send(page, `/task-runs/${runId}/artifacts`, {
    claimToken,
    objectKey: upload.objectKey,
    relativeStorePath: output.path,
    sizeBytes: bytes.length,
    contentType: output.contentType,
  });
  await send(page, `/task-runs/${runId}/completions`, {
    claimToken,
    status: "succeeded",
    resultJson: {},
    errorJson: null,
  });
};

const folderTable = (page: Page) =>
  page.getByRole("table", { name: "Files in this folder" });

const openFolder = async (page: Page, name: string): Promise<void> => {
  await folderTable(page).getByRole("link", { name, exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Folder" }).getByText(name, {
      exact: true,
    }),
  ).toBeVisible();
};

test("uploads a file, browses /runs and previews a run output", async ({
  page,
}) => {
  test.slow();
  const project = await createProject(page, {
    name: `Project files ${crypto.randomUUID()}`,
    description: "Settings → Files end to end.",
  });
  await seedRunOutput(page, project, {
    path: "notes/summary.json",
    contentType: "application/json",
    text: JSON.stringify({ verdict: "all checks passed" }),
  });
  const filesPath = `${projectRoutePath(project.location)}/settings/files`;

  await page.goto(filesPath);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: "weekly.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Weekly report\n\nShipped Files."),
  });
  const uploadDialog = page.getByRole("form", { name: "Upload weekly.md" });
  await uploadDialog.getByLabel("Folder").fill("/reports");
  await uploadDialog.getByRole("button", { name: "Upload" }).click();
  await expect(uploadDialog).toBeHidden();

  await page.goto(`${filesPath}?path=/reports`);
  await folderTable(page)
    .getByRole("button", { name: "weekly.md", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Weekly report" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();

  await page.goto(`${filesPath}?path=/runs`);
  await openFolder(page, "Other");
  await openFolder(page, "Summarize");
  const runFolder = folderTable(page).getByRole("link");
  await expect(runFolder).toHaveCount(1);
  await openFolder(page, (await runFolder.textContent()) ?? "");
  await openFolder(page, "notes");
  await folderTable(page)
    .getByRole("button", { name: "summary.json", exact: true })
    .click();
  await expect(
    page.locator("pre").getByText("all checks passed", { exact: false }),
  ).toBeVisible();
});
