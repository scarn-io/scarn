import { beforeAll, describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { EnvironmentContentInput } from "@/pipeline-definitions/environment/contracts/environment-format";
import { createAppContext } from "@/lib/di";
import { createScarnApiClient } from "tests/treaty";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  environmentContent,
  uniqueEnvironmentName,
} from "../../environment/integration/environment-test-support";
import { singleStepPipelineDocument } from "../../pipeline-test-support";

const NODE_ID = "only-step";

describe("publishing a pipeline whose node chooses an environment", () => {
  let apiClient: ReturnType<typeof createScarnApiClient>;
  let projectId: UuidV7;
  let headers: { authorization: string };
  let stepEnvironment: string;
  let withInputs: string;

  const putEnvironment = async (
    overrides: Partial<EnvironmentContentInput> = {},
  ): Promise<string> => {
    const name = uniqueEnvironmentName();
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put({ content: environmentContent(overrides) }, { headers }),
    );
    return name;
  };

  const putStep = async (
    fields: Record<string, unknown> = {},
  ): Promise<string> => {
    const step = await unwrapAsync(
      apiClient.api["step-definitions"].put(
        {
          projectId,
          key: `node-env-${crypto.randomUUID()}`,
          name: "Node environment step",
          kind: "user_defined",
          version: 1,
          description: null,
          prompt: "Do the thing",
          inputSchemaJson: {
            type: "object",
            properties: { previewUrl: { type: "string" } },
          },
          resultSchemaJson: null,
          status: "active",
          environment: { kind: "named", name: stepEnvironment },
          ...fields,
        } as never,
        { headers },
      ),
    );
    return step.key;
  };

  const publish = async (
    stepKey: string,
    environment: { name: string; inputs?: Record<string, string> },
  ) => {
    const base = singleStepPipelineDocument(
      `pipeline-${crypto.randomUUID()}`,
      stepKey,
    );
    const node = base.nodes[NODE_ID];
    const document: PipelineDocument = {
      ...base,
      nodes: {
        ...base.nodes,
        [NODE_ID]: { ...(node as object), environment } as never,
      },
    };
    return await apiClient.api["pipeline-definitions"].post(
      { projectId, key: document.key, name: "Node environment", document },
      { headers },
    );
  };

  const expectRefused = (
    response: Awaited<ReturnType<typeof publish>>,
    code: string,
  ) => {
    expect(response.status).toBe(422);
    expect(response.error?.value).toMatchObject({ code });
    expect(JSON.stringify(response.error?.value)).toContain(NODE_ID);
  };

  beforeAll(async () => {
    apiClient = createScarnApiClient(createApp(createAppContext()));
    const owner = await createTestUserAndSession({
      email: `node-environment-${crypto.randomUUID()}@example.com`,
    });
    headers = owner.authHeaders;
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Node environment project",
          description: null,
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    projectId = parseUuidV7(project.id);
    stepEnvironment = await putEnvironment();
    withInputs = await putEnvironment({
      inputsSchemaJson: {
        type: "object",
        properties: {
          appUrl: { type: "string", format: "uri" },
          locale: { type: "string", enum: ["en", "fr"], default: "en" },
        },
        required: ["appUrl", "locale"],
        additionalProperties: false,
      },
    });
  });

  concurrentTest(
    "an override on a named step with fitting inputs publishes",
    async () => {
      const response = await publish(await putStep(), {
        name: withInputs,
        inputs: { appUrl: "{{input.previewUrl}}" },
      });

      expect(response.status).toBe(200);
    },
  );

  concurrentTest("an override on a repo-default step publishes", async () => {
    const response = await publish(await putStep({ environment: null }), {
      name: stepEnvironment,
    });

    expect(response.status).toBe(200);
  });

  concurrentTest("an override on an inline step publishes", async () => {
    const stepKey = await putStep({
      environment: { kind: "inline", runtime: { kind: "devcontainer" } },
    });

    const response = await publish(stepKey, { name: stepEnvironment });

    expect(response.status).toBe(200);
  });

  concurrentTest(
    "an environment the project doesn't have is a 422 ENVIRONMENT_NOT_FOUND",
    async () => {
      expectRefused(
        await publish(await putStep(), { name: uniqueEnvironmentName() }),
        "ENVIRONMENT_NOT_FOUND",
      );
    },
  );

  concurrentTest(
    "the step's bindings don't count: an unbound required input is a 422 ENVIRONMENT_INPUT_MISSING",
    async () => {
      const stepKey = await putStep({
        environment: {
          kind: "named",
          name: withInputs,
          inputs: { appUrl: "https://example.test" },
        },
      });

      expectRefused(
        await publish(stepKey, { name: withInputs, inputs: { locale: "fr" } }),
        "ENVIRONMENT_INPUT_MISSING",
      );
    },
  );

  concurrentTest(
    "a literal that fails its field is a 422 ENVIRONMENT_INPUT_INVALID",
    async () => {
      expectRefused(
        await publish(await putStep(), {
          name: withInputs,
          inputs: { appUrl: "not a url" },
        }),
        "ENVIRONMENT_INPUT_INVALID",
      );
    },
  );

  concurrentTest(
    "a template naming no field of the step's input is a 422 ENVIRONMENT_INPUT_INVALID",
    async () => {
      expectRefused(
        await publish(await putStep(), {
          name: withInputs,
          inputs: { appUrl: "{{input.nope}}" },
        }),
        "ENVIRONMENT_INPUT_INVALID",
      );
    },
  );

  concurrentTest(
    "a code step on an image runtime is a 422 ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
    async () => {
      const image = await putEnvironment({
        runtime: { kind: "image", ref: "ghcr.io/example/app:1" },
      });
      const stepKey = await putStep({
        kind: "code",
        prompt: undefined,
        entrypointJson: { sourceFile: ".scarn/steps/sync.ts" },
        resultSchemaJson: { type: "object" },
        environment: null,
      });

      expectRefused(
        await publish(stepKey, { name: image }),
        "ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
      );
    },
  );

  concurrentTest(
    "a repo.baseBranch var the override lacks is a 422 ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
    async () => {
      const ticketVar = {
        name: "TICKET",
        source: "value" as const,
        value: "T-1",
        secret: false,
        applies: "both" as const,
      };
      const withTicket = await putEnvironment({ vars: [ticketVar] });
      const stepKey = await putStep({
        environment: { kind: "named", name: withTicket },
        repo: { mode: "readOnly", baseBranch: "feature/{{env.TICKET}}" },
      });

      expectRefused(
        await publish(stepKey, { name: stepEnvironment }),
        "ENVIRONMENT_OVERRIDE_INCOMPATIBLE",
      );
      expect((await publish(stepKey, { name: withTicket })).status).toBe(200);
    },
  );
});
