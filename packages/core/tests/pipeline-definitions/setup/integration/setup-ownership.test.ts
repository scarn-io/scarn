/**
 * No direct edits (setups-and-library decision 19): the step and pipeline
 * routes a push doesn't use (create, archive, activate) refuse a key a setup
 * owns, naming the setup, and write nothing; turning the setup's automation
 * off and on still works. The routes a push uses take the key over
 * (`setup-takeover.test.ts`). A builder
 * draft on a setup-owned key saves and changes nothing live, and Save
 * refuses it until it goes through the setup.
 */
import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { createScarnTreaty } from "tests/treaty";
import { serialTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { buildAgentStepDefinitionPayload } from "../../pipeline-test-support";
import { installRowCounts } from "./install-library-setup-support";

const SDK_VERSION = "1.4.2";
const INTEGRITY = `sha512-${Buffer.alloc(64, 7).toString("base64")}`;

const errorOf = (error: { value: unknown } | null | undefined) =>
  error?.value as
    | { code?: string; meta?: Record<string, unknown>; status?: number }
    | undefined;

describe("definitions a setup owns", () => {
  const api = createScarnTreaty(
    createApp(
      createAppContext({
        libraryPackageInfo: { version: SDK_VERSION, integrity: INTEGRITY },
      }),
    ),
  );
  let headers: { authorization: string };
  let projectId: UuidV7;
  let baseKey: string;
  let setup: { id: string; key: string; kind: string };
  let pipelineId: string;
  let stepKey: string;
  let stepId: string;

  const project = () => api.api.projects({ projectId });

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `setup-ownership-${crypto.randomUUID()}@example.com`,
    });
    headers = owner.authHeaders;
    const created = await unwrapAsync(
      api.api.projects.post(
        {
          name: "Setup ownership project",
          description: "Project for the direct-edit guard",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    projectId = parseUuidV7(created.id);
    baseKey = `bug-repro-${crypto.randomUUID().slice(0, 8)}`;
    const installed = await unwrapAsync(
      project().setups.post(
        { entryRef: "scarn/bug-repro", options: {}, baseKey },
        { headers },
      ),
    );
    setup = { id: installed.setup.id, key: baseKey, kind: "library" };
    pipelineId = installed.pipeline?.id ?? "";
    const firstStep = installed.steps[0];
    if (!firstStep) throw new Error("bug-repro installed no steps");
    stepKey = firstStep.key;
    stepId = firstStep.id;
  });

  const expectOwned = (
    error: { value: unknown } | null | undefined,
    definitionKind: string,
    key: string,
  ) => {
    expect(errorOf(error)).toMatchObject({
      status: 409,
      code: "DEFINITION_OWNED_BY_SETUP",
      meta: { definitionKind, key, setup },
    });
  };

  const livePipeline = async () =>
    (await unwrapAsync(project()["pipeline-definitions"].get({ headers }))).find(
      (each) => each.key === baseKey,
    );

  serialTest(
    "step create and archive and pipeline activate and archive are refused naming the setup, and nothing is written",
    async () => {
      const before = await installRowCounts(projectId);
      const pipelineBefore = await livePipeline();

      const posted = await api.api["step-definitions"].post(
        buildAgentStepDefinitionPayload(projectId, stepKey),
        { headers },
      );
      expectOwned(posted.error, "step", stepKey);

      const archivedStep = await api.api
        ["step-definitions"]({ stepDefinitionId: stepId })
        .archive.put(undefined, { headers });
      expectOwned(archivedStep.error, "step", stepKey);

      const activated = await api.api
        ["pipeline-definitions"]({ pipelineDefinitionId: pipelineId })
        .versions({ version: 1 })
        .activate.put(undefined, { headers });
      expectOwned(activated.error, "pipeline", baseKey);

      const archivedPipeline = await api.api
        ["pipeline-definitions"]({ pipelineDefinitionId: pipelineId })
        .archive.put(undefined, { headers });
      expectOwned(archivedPipeline.error, "pipeline", baseKey);

      expect(await installRowCounts(projectId)).toEqual(before);
      expect(await livePipeline()).toEqual(pipelineBefore);
    },
  );

  serialTest("the setup's automation can be disabled and enabled", async () => {
    const disabled = await unwrapAsync(
      project().automations({ key: baseKey }).disable.post(undefined, { headers }),
    );
    expect(disabled.enabled).toBe(false);
    const enabled = await unwrapAsync(
      project().automations({ key: baseKey }).enable.post(undefined, { headers }),
    );
    expect(enabled.enabled).toBe(true);
  });

  serialTest("a git-owned key is unaffected", async () => {
    const key = `git-step-${crypto.randomUUID().slice(0, 8)}`;
    await unwrapAsync(
      api.api["step-definitions"].put(
        buildAgentStepDefinitionPayload(projectId, key),
        { headers },
      ),
    );
    const edited = await unwrapAsync(
      api.api["step-definitions"].put(
        { ...buildAgentStepDefinitionPayload(projectId, key), prompt: "Edited." },
        { headers },
      ),
    );
    expect(edited).toMatchObject({ key, version: 2, prompt: "Edited." });
  });
});
