/**
 * Step versions are immutable (plan `setups-and-library` decision 6): a push
 * with new content inserts the next version, a push with the same content
 * writes nothing, and pipeline versions and runs keep the versions they
 * pinned.
 */
import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import {
  buildAgentStepDefinitionPayload,
  chainedPipelineDocument,
  createPipelineFromDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import { createPipelineRunHarness } from "tests/pipeline-executions/pipeline-run/integration/pipeline-run-test-support";
import { serialTest, unwrapAsync } from "tests/utils";

describe("immutable step versions", () => {
  const harness = createPipelineRunHarness("immutable-step-versions");

  beforeAll(async () => {
    await harness.setUp();
  });

  const put = async (
    body: ReturnType<typeof buildAgentStepDefinitionPayload>,
  ) =>
    await unwrapAsync(
      harness.apiClient.api["step-definitions"].put(body, {
        headers: harness.requireSetup().headers,
      }),
    );

  const stepPayload = () =>
    buildAgentStepDefinitionPayload(
      harness.requireSetup().projectId,
      harness.uniqueKey("immutable"),
    );

  serialTest("pushing an unchanged step writes nothing", async () => {
    const payload = stepPayload();
    const first = await put(payload);

    const again = await put({ ...payload, version: 7 });

    expect(again.id).toBe(first.id);
    expect(again.version).toBe(1);
    expect(again.updatedAt).toEqual(first.updatedAt);
    expect(
      await harness.appContext.stepDefinitionRepo.loadLatestVersionNumber(
        harness.requireSetup().projectId,
        payload.key,
      ),
    ).toBe(1);
  });

  serialTest(
    "pushing a changed step inserts the next version, whatever version the client sends",
    async () => {
      const payload = stepPayload();
      const first = await put(payload);

      const second = await put({
        ...payload,
        prompt: "Return a different result payload.",
        version: 1,
      });

      expect(second.id).not.toBe(first.id);
      expect(second.version).toBe(2);
      const original = await harness.appContext.stepDefinitionRepo.load(
        parseUuidV7(first.id),
      );
      expect(original).toMatchObject({
        version: 1,
        status: "active",
        prompt: payload.prompt,
      });
      expect(
        await harness.appContext.stepDefinitionRepo.findByKey(
          harness.requireSetup().projectId,
          payload.key,
        ),
      ).toMatchObject({ id: second.id });
      const listed = await unwrapAsync(
        harness.apiClient.api["step-definitions"].get({
          query: { projectId: harness.requireSetup().projectId },
          headers: harness.requireSetup().headers,
        }),
      );
      expect(
        listed.filter((step) => step.key === payload.key).map((s) => s.id),
      ).toEqual([second.id]);
    },
  );

  serialTest(
    "pushing a changed step leaves an older pipeline version's pinned step unchanged",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const payload = stepPayload();
      const first = await put(payload);
      const document = chainedPipelineDocument(harness.uniqueKey("pinned"), [
        { nodeId: "only", stepKey: payload.key },
      ]);
      const pipeline = await createPipelineFromDocument(
        harness.apiClient,
        headers,
        projectId,
        document,
      );

      const second = await put({ ...payload, prompt: "Changed prompt." });
      const republished = await unwrapAsync(
        harness.apiClient.api["pipeline-definitions"]({
          pipelineDefinitionId: parseUuidV7(pipeline.id),
        }).versions.post({ document }, { headers }),
      );

      const versionOf = async (version: number) =>
        await unwrapAsync(
          harness.apiClient.api["pipeline-definitions"]({
            pipelineDefinitionId: parseUuidV7(pipeline.id),
          })
            .versions({ version })
            .get({ headers }),
        );
      expect(republished.version.version).toBe(2);
      expect((await versionOf(1)).steps).toEqual([
        { stepKey: payload.key, stepDefinitionId: first.id },
      ]);
      expect((await versionOf(2)).steps).toEqual([
        { stepKey: payload.key, stepDefinitionId: second.id },
      ]);
      expect(
        await harness.appContext.stepDefinitionRepo.load(parseUuidV7(first.id)),
      ).toMatchObject({ prompt: payload.prompt, version: 1 });
    },
  );

  serialTest(
    "a run in progress keeps its step versions across a push",
    async () => {
      const payload = stepPayload();
      const first = await put(payload);
      const { executionId, workItemId } = await harness.startRun(
        chainedPipelineDocument(harness.uniqueKey("in-progress"), [
          { nodeId: "a", stepKey: payload.key },
          { nodeId: "b", stepKey: payload.key },
        ]),
      );

      const second = await put({ ...payload, prompt: "Changed mid-run." });
      expect(second.id).not.toBe(first.id);

      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      await harness.claimOne(workItemId);
      const run = await harness.getRun(executionId);
      const taskRunId = harness.visitOf(run, "b").tasks.at(-1)?.taskId;
      if (!taskRunId) {
        throw new Error("Expected a Task for node b");
      }
      const taskRun = await harness.appContext.taskRunRepo.load(taskRunId);
      const task = taskRun
        ? await harness.appContext.taskRepo.load(taskRun.taskId)
        : null;
      expect(task?.stepDefinitionId).toBe(parseUuidV7(first.id));
    },
  );
});
