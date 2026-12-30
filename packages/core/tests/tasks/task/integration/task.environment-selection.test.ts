import { describe, expect } from "bun:test";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  environmentContent,
  uniqueEnvironmentName,
} from "tests/pipeline-definitions/environment/integration/environment-test-support";
import {
  expect422,
  fromStep,
  useEnvironmentSelectionProject,
} from "./task-environment-selection-test-support";

describe("starting a Task in a chosen environment", () => {
  const { publish, deleteEnvironment, putStep, postTask, configOf } =
    useEnvironmentSelectionProject("environment-override");

  describe("prompt Tasks", () => {
    concurrentTest(
      "without an environment run on the repo default, read-only",
      async () => {
        const { task } = await unwrapAsync(postTask({ prompt: "Look around" }));
        expect(await configOf(task.taskExecutionConfigId)).toMatchObject({
          environment: null,
          git: { mode: "readOnly" },
          mcp: null,
        });
      },
    );

    concurrentTest(
      "with an override run in a derived config naming the environment",
      async () => {
        const name = await publish();
        const { task } = await unwrapAsync(
          postTask({ prompt: "Look around" }, { name }),
        );
        expect(await configOf(task.taskExecutionConfigId)).toMatchObject({
          environment: { kind: "named", name },
          git: { mode: "readOnly" },
          mcp: null,
        });
      },
    );

    concurrentTest(
      "two Tasks with the same override share one derived config",
      async () => {
        const name = await publish();
        const first = await unwrapAsync(postTask({ prompt: "One" }, { name }));
        const second = await unwrapAsync(postTask({ prompt: "Two" }, { name }));
        expect(first.task.taskExecutionConfigId).not.toBeNull();
        expect(second.task.taskExecutionConfigId).toBe(
          first.task.taskExecutionConfigId,
        );
      },
    );

    concurrentTest("an unknown environment is a 422", async () => {
      expect422(
        await postTask(
          { prompt: "Look around" },
          { name: uniqueEnvironmentName() },
        ),
        "ENVIRONMENT_NOT_FOUND",
      );
    });

    concurrentTest(
      "extra connectors are refused with a 422 naming their replacement",
      async () => {
        const { error } = await postTask({ prompt: "Look around" }, {
          extraConnectors: [{ connectorId: "datadog", vars: {} }],
        } as never);
        expect(error?.status).toBe(422);
        expect(JSON.stringify(error?.value)).toContain("@scarn/sdk/connectors");
      },
    );

    concurrentTest("a deleted environment is a 422", async () => {
      const name = await publish();
      await deleteEnvironment(name);
      expect422(
        await postTask({ prompt: "Look around" }, { name }),
        "ENVIRONMENT_NOT_FOUND",
      );
    });
  });

  describe("step Tasks", () => {
    concurrentTest(
      "without an environment keep the step's config",
      async () => {
        const name = await publish();
        const step = await putStep({ environment: { kind: "named", name } });
        const { task } = await unwrapAsync(postTask(fromStep(step)));
        expect(await configOf(task.taskExecutionConfigId)).toMatchObject({
          environment: { kind: "named", name },
        });
      },
    );

    concurrentTest(
      "with an override keep the step's repo and MCP servers in the derived config",
      async () => {
        const stepEnvironment = await publish();
        const override = await publish();
        const step = await putStep({
          environment: { kind: "named", name: stepEnvironment },
          repo: { mode: "readOnly" },
          opencodeMcpJson: {
            docs: { type: "remote", url: "https://docs.example.com/mcp" },
          },
        });
        const { task } = await unwrapAsync(
          postTask(fromStep(step), { name: override }),
        );
        expect(await configOf(task.taskExecutionConfigId)).toMatchObject({
          environment: { kind: "named", name: override },
          git: { mode: "readOnly" },
          mcp: { docs: { type: "remote" } },
        });
      },
    );

    concurrentTest(
      "an override replaces an inline step environment and keeps the step's repo",
      async () => {
        const name = await publish();
        const step = await putStep({
          environment: { kind: "inline", runtime: { kind: "devcontainer" } },
          repo: { mode: "readOnly" },
        });
        const { task } = await unwrapAsync(postTask(fromStep(step), { name }));
        expect(await configOf(task.taskExecutionConfigId)).toMatchObject({
          environment: { kind: "named", name },
          git: { mode: "readOnly" },
        });
      },
    );

    concurrentTest("a code step can't get a host environment", async () => {
      const name = await publish(
        environmentContent({ runtime: { kind: "host" }, vars: [] }),
      );
      const step = await putStep({
        kind: "code",
        prompt: undefined,
        entrypointJson: { sourceFile: ".scarn/steps/lookup.ts" },
        resultSchemaJson: { type: "object" },
      });
      const result = await postTask(fromStep(step), { name });
      expect422(result, "ENVIRONMENT_OVERRIDE_INCOMPATIBLE");
      expect(result.error?.value).toMatchObject({
        meta: { reason: "code_step_host_runtime" },
      });
    });

    concurrentTest.each([
      {
        reason: "base_branch_env",
        repo: { mode: "readOnly", baseBranch: "{{env.TICKET}}" },
      },
      {
        reason: "commit_sha_env",
        repo: { mode: "commit", sha: "{{env.TICKET}}" },
      },
    ] as const)(
      "every {{env.X}} in the step's checkout must be a non-secret var of the environment ($reason)",
      async ({ reason, repo }) => {
        const fits = await publish(
          environmentContent({
            vars: [
              { name: "TICKET", source: "value", value: "main", secret: false },
            ],
          }),
        );
        const secret = await publish(
          environmentContent({
            vars: [{ name: "TICKET", source: "secret", secretName: "TICKET" }],
          }),
        );
        const undeclared = await publish();
        const step = await putStep({
          environment: { kind: "named", name: fits },
          repo,
        });
        await unwrapAsync(postTask(fromStep(step), { name: fits }));
        for (const name of [secret, undeclared]) {
          const result = await postTask(fromStep(step), { name });
          expect422(result, "ENVIRONMENT_OVERRIDE_INCOMPATIBLE");
          expect(result.error?.value).toMatchObject({
            meta: { reason },
          });
        }
      },
    );
  });
});
