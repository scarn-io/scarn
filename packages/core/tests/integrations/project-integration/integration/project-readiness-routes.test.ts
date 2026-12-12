import { expect, test } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { DrizzleProjectIntegrationRepo } from "@/integrations/project-integration/infra/drizzle-project-integration-repo";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import { DrizzleGitHubInstallationRepo } from "@/integrations/github-installation/infra/drizzle-github-installation-repo";
import {
  createSecretsTestClient,
  createSecretsTestUser,
} from "tests/secrets/secret/integration/secret-test-support";
import { unwrapAsync } from "tests/utils";

test("readiness exposes missing connection, unknown and missing Actions grants, then ready, without enriching public lists", async () => {
  const client = createSecretsTestClient();
  const owner = await createSecretsTestUser();
  const headers = owner.authHeaders;
  const project = await unwrapAsync(
    client.api.projects.post(
      {
        name: `Readiness ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/readiness.git",
      },
      { headers },
    ),
  );
  const routes = client.api.projects({ projectId: project.id });
  await unwrapAsync(
    routes.automations({ key: "builds" }).put(
      {
        document: {
          kind: "automation",
          schemaVersion: 1,
          key: "builds",
          scope: "project",
          rules: [
            {
              key: "completed",
              event: "integrations.github.workflow_run",
              next: { routes: [{ kind: "skip" }] },
            },
          ],
        },
      },
      { headers },
    ),
  );
  const missing = await unwrapAsync(
    routes.integrations.readiness.get({ headers }),
  );
  expect(missing.automations[0]?.statuses[0]).toMatchObject({
    missingIntegration: true,
    ready: false,
    installationSettingsUrls: [],
  });
  expect(
    missing.integrations
      .find((item) => item.kind === "github_app")
      ?.waitingAutomations.map((item) => item.key),
  ).toEqual(["builds"]);
  const installationId = `${String(Date.now())}${String(Math.floor(Math.random() * 100000))}`;
  await new DrizzleProjectIntegrationRepo().create(
    GitHubAppProjectIntegration.create({
      projectId: parseUuidV7(project.id),
      installationId,
      scope: { repos: [{ id: 123, fullName: "example/readiness" }] },
    }),
  );
  const unknown = await unwrapAsync(
    routes.integrations.readiness.get({ headers }),
  );
  expect(unknown.automations[0]?.statuses[0]).toMatchObject({
    missingIntegration: false,
    unknown: true,
    missingPermissions: ["actions"],
    missingEvents: ["workflow_run"],
    installationSettingsUrls: [
      `https://github.com/settings/installations/${installationId}`,
    ],
  });
  const repo = new DrizzleGitHubInstallationRepo();
  const installation = GitHubInstallationEntity.create({
    installationId,
    accountLogin: "example",
    accountType: "Organization",
    targetType: "selected",
    selectedRepositories: [{ id: 123, fullName: "example/readiness" }],
    grants: { events: ["workflow_run"], permissions: {} },
  });
  await repo.upsert(installation);
  const unapproved = await unwrapAsync(
    routes.integrations.readiness.get({ headers }),
  );
  expect(unapproved.automations[0]?.statuses[0]).toMatchObject({
    unknown: false,
    missingPermissions: ["actions"],
    missingEvents: [],
    ready: false,
  });
  await repo.upsert(
    installation.withMetadata({
      accountLogin: "example",
      accountType: "Organization",
      targetType: "selected",
      selectedRepositories: [{ id: 123, fullName: "example/readiness" }],
      grants: { events: ["workflow_run"], permissions: { actions: "read" } },
    }),
  );
  const ready = await unwrapAsync(
    routes.integrations.readiness.get({ headers }),
  );
  expect(ready.automations[0]?.statuses[0]).toMatchObject({
    ready: true,
    unknown: false,
    missingPermissions: [],
    missingEvents: [],
    installationSettingsUrls: [
      `https://github.com/organizations/example/settings/installations/${installationId}`,
    ],
  });
  expect(
    ready.integrations.find((item) => item.kind === "github_app")
      ?.waitingAutomations,
  ).toEqual([]);
  const publicShape = await unwrapAsync(routes.automations.get({ headers }));
  expect(JSON.stringify(publicShape)).not.toContain("installationSettingsUrls");
  expect(JSON.stringify(publicShape)).not.toContain(installationId);
});
