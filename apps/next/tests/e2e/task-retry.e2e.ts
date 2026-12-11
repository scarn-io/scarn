import { expect, test } from "@playwright/test";
import { projectRoutePath } from "./models/pages/project-route";
import { apiPost, createProject, createWorkItem } from "./support/seed";

test("a user retries a failed Task and a worker completes the new attempt", async ({
  page,
}) => {
  test.slow();
  const project = await createProject(page, {
    name: "Task retry e2e",
    description: "Manual retry worker lifecycle",
  });
  const projectId = project.id;
  const projectPath = projectRoutePath(project.location);
  const { id: workItemId } = await createWorkItem(page, {
    projectId,
    title: "Retry a failed attempt",
    description: "Keep both attempts visible.",
  });
  const post = async <T>(path: string, data: Record<string, unknown>) =>
    await apiPost<T>(page, path, data);
  const step = await post<{ id: string }>("/step-definitions", {
    projectId,
    key: `retry_e2e_${crypto.randomUUID()}`,
    name: "Retry smoke step",
    description: "Retry smoke step",
    version: 1,
    kind: "user_defined",
    prompt: "Return a result.",
    inputSchemaJson: { type: "object" },
    resultSchemaJson: { type: "object" },
    status: "active",
    repo: { mode: "readOnly" },
  });
  const created = await post<{ task: { id: string }; run: { id: string } }>(
    "/tasks",
    {
      projectId,
      workItemId,
      stepDefinitionId: step.id,
      stepDefinitionVersion: 1,
      inputJson: null,
    },
  );
  type Claim = { task: { id: string }; claimToken: string };
  const claim = async (runId: string) => {
    const claims = await post<Claim[]>("/task-runs/claims", {
      projectId,
      workItemId,
      workerId: `retry-e2e-${crypto.randomUUID()}`,
      batchSize: 1,
      leaseDurationSeconds: 120,
    });
    const claimed = claims.find((candidate) => candidate.task.id === runId);
    if (!claimed) throw new Error(`Expected worker claim for ${runId}`);
    return claimed.claimToken;
  };
  await post(`/task-runs/${created.run.id}/completions`, {
    claimToken: await claim(created.run.id),
    status: "failed",
    resultJson: null,
    errorJson: { name: "Scarn.StepFailed", message: "First attempt failed" },
  });
  const taskPath = `${projectPath}/runs/tasks/${created.task.id}`;
  await page.goto(taskPath);
  const retry = page.getByRole("button", { name: "Retry task", exact: true });
  await expect(retry).toBeVisible();
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/tasks/${created.task.id}/retry`) &&
      response.request().method() === "POST",
  );
  await retry.click();
  const retried = (await (await responsePromise).json()) as {
    taskRunId: string;
  };
  await expect(retry).toBeHidden();
  const sidebar = page.getByRole("complementary", { name: "Task" });
  const runDivider = (runNumber: number) =>
    page
      .getByTestId("task-transcript-scroll")
      .locator(`[data-run-start="${String(runNumber)}"]`);
  await expect(runDivider(2)).toBeVisible();
  await post(`/task-runs/${retried.taskRunId}/completions`, {
    claimToken: await claim(retried.taskRunId),
    status: "succeeded",
    resultJson: { done: true },
    errorJson: null,
  });
  await page.reload();
  await expect(sidebar.getByText("Succeeded", { exact: true })).toBeVisible();
  await expect(sidebar.getByTestId("task-properties")).toContainText(
    "2 · latest succeeded",
  );
  await expect(runDivider(1)).toContainText("failed");
  await expect(runDivider(2)).toBeVisible();
  await expect(runDivider(2)).not.toContainText("failed");
  await expect(
    runDivider(2).getByRole("button", { name: "Output" }),
  ).toBeVisible();
  await expect(retry).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(taskPath);
});
