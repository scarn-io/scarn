import type { AutomationDocument } from "@scarn/shared-core/automations";
import { describe, expect } from "bun:test";
import { createAppContext } from "@/lib/di";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import {
  GitHubAppProjectIntegration,
  GitHubTokenProjectIntegration,
} from "@/integrations/project-integration/domain/project-integration-entity";
import type { GitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants";
import {
  listIntegrationRuleAutomations,
  listWaitingIntegrationAutomations,
} from "@/pipeline-definitions/automation/application/integration-rule-checks";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createAutomationFixture,
  projectAutomationDocument,
  publishAutomationRequest,
} from "./automation-test-support";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
} from "./automation-runner-test-support";
import { grant } from "tests/tasks/task/grants-test-support";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";

describe("publish integration warnings", () => {
  concurrentTest(
    "GitHub pipeline targets warn about work-item grants without blocking publish",
    async () => {
      const h = await createRunnerHarness("github-project-grants");
      const step = await h.createStep("answer", {
        grants: [grant("read", "project"), grant("update", "self")],
      });
      const pipeline = await createPipelineFromDocument(
        h.apiClient,
        h.headers,
        h.projectId,
        singleStepPipelineDocument(uniqueKey("github-pipeline"), step.key),
      );
      const published = await h.publish(
        projectAutomation(uniqueKey("github"), [
          {
            key: "issues",
            event: "integrations.github.issues",
            next: { routes: [{ kind: "pipeline", to: pipeline.key }] },
          },
        ]),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toContain(
        `pipeline "${pipeline.key}" step "${step.key}" has self grants, which a integrations.github.issues run (no work item) won't get`,
      );
      const invalid = await h.apiClient.api
        .projects({ projectId: h.projectId })
        .automations({ key: "github-step-grants" })
        .put(
          {
            document: projectAutomation("github-step-grants", [
              {
                key: "issues",
                event: "integrations.github.issues",
                next: { routes: [{ kind: "step", to: step.key }] },
              },
            ]) as unknown as AutomationDocument,
          },
          { headers: h.headers },
        );
      expect(invalid.error?.status).toBe(422);
      expect(invalid.error?.value).toMatchObject({
        code: "AUTOMATION_DOCUMENT_INVALID",
      });
    },
  );
  concurrentTest(
    "connection and grant warnings are nonblocking and refreshed on unchanged publish",
    async () => {
      const h = await createAutomationFixture("github-publish-warnings");
      const deps = createAppContext();
      const document = projectAutomationDocument(
        `github-${crypto.randomUUID()}`,
        [
          {
            key: "issues",
            event: "integrations.github.issues",
            next: { routes: [{ kind: "pipeline", to: h.pipelineKey }] },
          },
        ],
      );
      const publish = () =>
        unwrapAsync(publishAutomationRequest(h, document, h.headers));
      const first = await publish();
      expect(first.published).toBe(true);
      expect(first.warnings).toHaveLength(1);
      expect(first.warnings[0]).toContain("AUTOMATION_INTEGRATION_MISSING:");
      await deps.projectIntegrationRepo.create(
        GitHubTokenProjectIntegration.create({
          projectId: h.projectId,
          scope: { repos: [{ id: 1, fullName: "example/token-only" }] },
        }),
      );
      const tokenOnly = await publish();
      expect(tokenOnly.published).toBe(false);
      expect(tokenOnly.warnings).toEqual(first.warnings);

      const installationId =
        String(Date.now()) + String(Math.floor(Math.random() * 100000));
      const saveGrants = (grants: GitHubInstallationGrants | null) =>
        deps.githubInstallationRepo.upsert(
          GitHubInstallationEntity.create({
            installationId,
            grants,
            accountLogin: "example",
            accountType: "Organization",
            targetType: "all",
            selectedRepositories: null,
            installedByUserId: h.ownerUserId,
          }),
        );
      await saveGrants(null);
      await deps.projectIntegrationRepo.create(
        GitHubAppProjectIntegration.create({
          projectId: h.projectId,
          installationId,
          scope: { repos: [{ id: 2, fullName: "example/app" }] },
        }),
      );
      const unknown = await publish();
      expect(unknown.published).toBe(false);
      expect(unknown.warnings).toHaveLength(1);
      expect(unknown.warnings[0]).toContain("AUTOMATION_EVENT_NOT_GRANTED:");
      expect(unknown.warnings[0]).toContain("unknown");
      const incompleteGrants: GitHubInstallationGrants[] = [
        { events: [], permissions: { issues: "read" } },
        { events: ["issues"], permissions: {} },
      ];
      for (const grants of incompleteGrants) {
        await saveGrants(grants);
        const missing = await publish();
        expect(missing.published).toBe(false);
        expect(missing.warnings).toHaveLength(1);
        expect(missing.warnings[0]).toContain("AUTOMATION_EVENT_NOT_GRANTED:");
      }
      const waiting = await listWaitingIntegrationAutomations(
        h.projectId,
        "github_app",
        deps,
      );
      expect(waiting.map((automation) => automation.key)).toEqual([
        first.automation.key,
      ]);
      expect(waiting[0]?.enabled).toBe(false);
      await saveGrants({ events: ["issues"], permissions: { issues: "read" } });
      const ready = await publish();
      expect(ready.published).toBe(false);
      expect(ready.warnings).toEqual([]);
      expect(
        await listWaitingIntegrationAutomations(
          h.projectId,
          "github_app",
          deps,
        ),
      ).toEqual([]);
      expect(
        (
          await listIntegrationRuleAutomations(
            h.projectId,
            "github_app",
            deps.automationRepo,
          )
        ).map((automation) => automation.key),
      ).toEqual([first.automation.key]);
      expect(ready.automation.latestVersion?.id).toBe(
        first.automation.latestVersion?.id,
      );
    },
  );
});
