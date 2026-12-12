import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnApiClient } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import type { ProjectContract } from "@/projects/project/contracts/project-contracts";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import v2CodePackageFixture from "../fixtures/v2-code-package.json";

const packagePayload = (projectId: UuidV7, versionSpec = "0.14.2") => {
  const key = `package_step_${crypto.randomUUID()}`;
  return {
    projectId,
    key,
    name: "Package step",
    description: null,
    version: 1,
    kind: "code" as const,
    entrypointJson: {
      ...v2CodePackageFixture.entrypointJson,
      kind: "package" as const,
      versionSpec,
      options: { ...v2CodePackageFixture.entrypointJson.options, key },
    },
    inputSchemaJson: { type: "object" },
    resultSchemaJson: { type: "object" },
    status: "active" as const,
  };
};

describe("step definition with a package entrypoint", () => {
  let apiClient: ReturnType<typeof createScarnApiClient>;
  let project: ProjectContract | undefined;
  let authHeaders: { authorization: string } | undefined;

  beforeAll(async () => {
    apiClient = createScarnApiClient(
      createApp(
        createAppContext({
          timeProvider: fixedTimeProvider(new Date("2026-12-11T12:00:00.000Z")),
        }),
      ),
    );
    const owner = await createTestUserAndSession({
      email: `step-definition-package-${crypto.randomUUID()}@example.com`,
    });
    authHeaders = owner.authHeaders;
    project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Package entrypoint project",
          description: null,
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
  });

  concurrentTest("an upsert round-trips the package entrypoint", async () => {
    if (!project || !authHeaders) throw new Error("setup did not complete");
    const payload = packagePayload(parseUuidV7(project.id));

    const created = await unwrapAsync(
      apiClient.api["step-definitions"].put(payload, {
        headers: { ...authHeaders },
      }),
    );
    const loaded = await unwrapAsync(
      apiClient.api["step-definitions"]({ stepDefinitionId: created.id }).get({
        headers: { ...authHeaders },
      }),
    );

    expect(created.entrypointJson).toEqual(payload.entrypointJson);
    expect(loaded.entrypointJson).toEqual(payload.entrypointJson);
  });

  for (const spec of [
    "file:../steps",
    "git+https://github.com/a/b.git",
    "^0.14.2",
  ]) {
    concurrentTest(`refuses the version spec ${spec}`, async () => {
      if (!project || !authHeaders) throw new Error("setup did not complete");
      const { data, error } = await apiClient.api["step-definitions"].put(
        packagePayload(parseUuidV7(project.id), spec),
        { headers: { ...authHeaders } },
      );
      expect(data).toBeNull();
      expect(error?.status).toBe(422);
    });
  }
});
