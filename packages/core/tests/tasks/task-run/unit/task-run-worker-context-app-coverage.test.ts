import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import type { GitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import {
  projectAppCoversRepo,
  type AppCoverageDeps,
} from "@/tasks/task-run/application/task-run-worker-context-app-coverage";

const projectId = createUuidV7();
const ownRepo = { id: 1, fullName: "acme/app" };
const otherRepo = { id: 2, fullName: "acme/lib" };
const CONTENTS_READ: GitHubInstallationGrants = {
  permissions: { contents: "read", issues: "write" },
  events: ["issues"],
};

const deps = (input: {
  repos: { id: number; fullName: string }[];
  grants: GitHubInstallationGrants | null;
  githubAppConfigured?: boolean;
}): AppCoverageDeps => ({
  projectIntegrationRepo: {
    listByProjectId: () =>
      Promise.resolve([
        GitHubAppProjectIntegration.create({
          projectId,
          installationId: "42",
          scope: { repos: input.repos },
        }),
      ]),
  },
  githubInstallationRepo: {
    findByInstallationId: () =>
      Promise.resolve(
        GitHubInstallationEntity.create({
          installationId: "42",
          accountLogin: "acme",
          accountType: "Organization",
          targetType: "selected",
          selectedRepositories: input.repos,
          grants: input.grants,
          installedByUserId: null,
        }),
      ),
  },
  githubAppConfigured: input.githubAppConfigured ?? true,
});

const covers = (
  input: Parameters<typeof deps>[0],
  gitUrl = "https://github.com/acme/app.git",
) => projectAppCoversRepo({ id: projectId, gitUrl }, deps(input));

describe("worker context repo.appCovered", () => {
  test("is true when the integration covers the repo and contents is granted", async () => {
    expect(await covers({ repos: [ownRepo], grants: CONTENTS_READ })).toBe(true);
    expect(
      await covers(
        { repos: [ownRepo], grants: CONTENTS_READ },
        "git@github.com:Acme/App.git",
      ),
    ).toBe(true);
  });

  test("is false when the integration doesn't cover the project's repo", async () => {
    expect(await covers({ repos: [otherRepo], grants: CONTENTS_READ })).toBe(
      false,
    );
    expect(
      await covers(
        { repos: [ownRepo], grants: CONTENTS_READ },
        "https://gitlab.com/acme/app.git",
      ),
    ).toBe(false);
  });

  test("is false until the installation is granted contents", async () => {
    expect(
      await covers({
        repos: [ownRepo],
        grants: { permissions: { issues: "write" }, events: ["issues"] },
      }),
    ).toBe(false);
    expect(await covers({ repos: [ownRepo], grants: null })).toBe(false);
  });

  test("is false when the server has no GitHub App configured", async () => {
    expect(
      await covers({
        repos: [ownRepo],
        grants: CONTENTS_READ,
        githubAppConfigured: false,
      }),
    ).toBe(false);
  });
});
