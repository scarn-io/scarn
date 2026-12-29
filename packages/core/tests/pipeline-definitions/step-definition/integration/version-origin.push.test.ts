/**
 * A push records where each version came from (plan `setups-and-library`
 * phase 1b): origin `push`, the acting user and the git commit and branch
 * the client sent. A push with the same content writes nothing, so the
 * existing version keeps its origin.
 */
import type { AutomationDocument } from "@scarn/shared-core/automations";
import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import {
  buildAgentStepDefinitionPayload,
  singleStepPipelineDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import {
  createAutomationFixture,
  workItemAutomationDocument,
  type AutomationFixture,
} from "tests/pipeline-definitions/automation/integration/automation-test-support";
import { serialTest, unwrapAsync } from "tests/utils";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER_COMMIT = "fedcba9876543210fedcba9876543210fedcba98";

describe("version origin on push", () => {
  let fixture: AutomationFixture;

  beforeAll(async () => {
    fixture = await createAutomationFixture("version-origin");
  });

  const headers = () => ({ headers: { ...fixture.headers } });
  const uniqueKey = (name: string) =>
    `${name}_${crypto.randomUUID().slice(0, 8)}`;

  const putStep = async (
    body: ReturnType<typeof buildAgentStepDefinitionPayload> & {
      gitCommit?: string;
      gitBranch?: string;
    },
  ) =>
    await unwrapAsync(
      fixture.apiClient.api["step-definitions"].put(body, headers()),
    );

  serialTest(
    "a pushed step records push, the user, the commit and the branch",
    async () => {
      const payload = buildAgentStepDefinitionPayload(
        fixture.projectId,
        uniqueKey("origin"),
      );

      const step = await putStep({
        ...payload,
        gitCommit: COMMIT.toUpperCase(),
        gitBranch: "main",
      });

      expect(step).toMatchObject({
        origin: "push",
        createdByUserId: fixture.ownerUserId,
        gitCommit: COMMIT,
        gitBranch: "main",
      });
    },
  );

  serialTest(
    "an unchanged push adds no version and keeps the existing origin",
    async () => {
      const payload = buildAgentStepDefinitionPayload(
        fixture.projectId,
        uniqueKey("unchanged"),
      );
      const first = await putStep({
        ...payload,
        gitCommit: COMMIT,
        gitBranch: "main",
      });

      const again = await putStep({
        ...payload,
        gitCommit: OTHER_COMMIT,
        gitBranch: "feature",
      });

      expect(again.id).toBe(first.id);
      expect(again).toMatchObject({ gitCommit: COMMIT, gitBranch: "main" });
      expect(
        await new DrizzleStepDefinitionRepo().loadLatestVersionNumber(
          fixture.projectId,
          payload.key,
        ),
      ).toBe(1);
    },
  );

  serialTest("a pushed step without git info records none", async () => {
    const step = await putStep(
      buildAgentStepDefinitionPayload(fixture.projectId, uniqueKey("nogit")),
    );

    expect(step).toMatchObject({
      origin: "push",
      createdByUserId: fixture.ownerUserId,
      gitCommit: null,
      gitBranch: null,
    });
  });

  serialTest("a malformed commit is rejected", async () => {
    const { error } = await fixture.apiClient.api["step-definitions"].put(
      {
        ...buildAgentStepDefinitionPayload(
          fixture.projectId,
          uniqueKey("badgit"),
        ),
        gitCommit: "not-a-commit",
      },
      headers(),
    );

    expect(error?.status).toBe(422);
  });

  serialTest(
    "pipeline versions record push, the user and git info on create and publish",
    async () => {
      const key = uniqueKey("pipeline");
      const created = await unwrapAsync(
        fixture.apiClient.api["pipeline-definitions"].post(
          {
            projectId: fixture.projectId,
            key,
            name: "Origin pipeline",
            document: singleStepPipelineDocument(key, fixture.planStepKey),
            gitCommit: COMMIT,
            gitBranch: "main",
          },
          headers(),
        ),
      );
      expect(created.currentVersion).toMatchObject({
        origin: "push",
        createdByUserId: fixture.ownerUserId,
        gitCommit: COMMIT,
        gitBranch: "main",
      });

      const published = await unwrapAsync(
        fixture.apiClient.api["pipeline-definitions"]({
          pipelineDefinitionId: parseUuidV7(created.id),
        }).versions.post(
          {
            document: {
              ...singleStepPipelineDocument(key, fixture.planStepKey),
              title: "Changed",
            },
            gitCommit: OTHER_COMMIT,
          },
          headers(),
        ),
      );
      expect(published.version).toMatchObject({
        version: 2,
        origin: "push",
        createdByUserId: fixture.ownerUserId,
        gitCommit: OTHER_COMMIT,
        gitBranch: null,
      });
    },
  );

  serialTest(
    "automation versions record push, the user and git info",
    async () => {
      const key = uniqueKey("automation");
      const published = await unwrapAsync(
        fixture.apiClient.api
          .projects({ projectId: fixture.projectId })
          .automations({ key })
          .put(
            {
              document: workItemAutomationDocument(
                key,
                [],
              ) as unknown as AutomationDocument,
              gitCommit: COMMIT,
              gitBranch: "release/1.0",
            },
            headers(),
          ),
      );

      expect(published.automation.latestVersion).toMatchObject({
        origin: "push",
        createdByUserId: fixture.ownerUserId,
        gitCommit: COMMIT,
        gitBranch: "release/1.0",
      });
    },
  );
});
