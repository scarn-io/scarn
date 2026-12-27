import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { createScarnApiClient } from "tests/treaty";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  environmentContent,
  uniqueEnvironmentName,
} from "../../environment/integration/environment-test-support";

describe("step definitions binding environment inputs", () => {
  let apiClient: ReturnType<typeof createScarnApiClient>;
  let projectId: UuidV7;
  let headers: { authorization: string };
  let environment: string;

  beforeAll(async () => {
    apiClient = createScarnApiClient(createApp(createAppContext()));
    const owner = await createTestUserAndSession({
      email: `environment-inputs-${crypto.randomUUID()}@example.com`,
    });
    headers = owner.authHeaders;
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Environment inputs project",
          description: null,
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers },
      ),
    );
    projectId = parseUuidV7(project.id);
    environment = uniqueEnvironmentName();
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .environments({ name: environment })
        .put(
          {
            content: environmentContent({
              inputsSchemaJson: {
                type: "object",
                properties: {
                  appUrl: { type: "string", format: "uri" },
                  locale: { type: "string", enum: ["en", "fr"], default: "en" },
                },
                required: ["appUrl", "locale"],
                additionalProperties: false,
              },
            }),
          },
          { headers },
        ),
    );
  });

  const putStep = async (inputs: Record<string, string>) =>
    await apiClient.api["step-definitions"].put(
      {
        projectId,
        key: `inputs-${crypto.randomUUID()}`,
        name: "Agent with environment inputs",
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
        environment: { kind: "named", name: environment, inputs },
      },
      { headers },
    );

  concurrentTest(
    "an unbound required input is a 422 ENVIRONMENT_INPUT_MISSING",
    async () => {
      const { data, error } = await putStep({ locale: "fr" });

      expect(data).toBeNull();
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "ENVIRONMENT_INPUT_MISSING",
      });
      expect(JSON.stringify(error?.value)).toContain(
        'input \\"appUrl\\" is required',
      );
    },
  );

  concurrentTest(
    "a literal that fails its field is a 422 ENVIRONMENT_INPUT_INVALID",
    async () => {
      const { data, error } = await putStep({ appUrl: "not a url" });

      expect(data).toBeNull();
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "ENVIRONMENT_INPUT_INVALID",
      });
      expect(JSON.stringify(error?.value)).toContain('format \\"uri\\"');
    },
  );

  concurrentTest(
    "an undeclared input is a 422 ENVIRONMENT_INPUT_UNKNOWN",
    async () => {
      const { error } = await putStep({
        appUrl: "https://example.test",
        region: "eu",
      });

      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "ENVIRONMENT_INPUT_UNKNOWN",
      });
    },
  );

  concurrentTest(
    "a template naming no field of the step's input is a 422 ENVIRONMENT_INPUT_INVALID",
    async () => {
      const { error } = await putStep({ appUrl: "{{input.nope}}" });

      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "ENVIRONMENT_INPUT_INVALID",
      });
    },
  );

  concurrentTest(
    "a template over the step's input and a defaulted input are accepted",
    async () => {
      const created = await unwrapAsync(
        putStep({ appUrl: "{{input.previewUrl}}" }),
      );

      expect(created.environment).toEqual({
        kind: "named",
        name: environment,
        inputs: { appUrl: "{{input.previewUrl}}" },
      });
    },
  );
});
