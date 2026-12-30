import { beforeAll, describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { projectMemberships } from "@/lib/db/schema";
import type { GitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants";
import {
  issueTaskRunGitCredential,
  type IssueTaskRunGitCredentialDeps,
} from "@/tasks/task-run/application/issue-task-run-git-credential";
import { REPO_WRITE_GRANT } from "@/tasks/task/domain/grants";
import { type Grant } from "@/tasks/task/contracts/grants";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  CODE_STEP_NOW as NOW,
  startClaimedScheduledRun,
} from "./task-run-code-step-test-support";
import {
  CONTENTS_WRITE,
  TEST_APP_PRIVATE_KEY as privateKey,
  expectCoreError,
  fakeGitHub,
  linkGitHubAppIntegration,
  seedGitHubInstallation,
} from "./issue-task-run-git-credential-test-support";

describe("issueTaskRunGitCredential", () => {
  const timeProvider = fixedTimeProvider(NOW);
  const appContext = createAppContext({ timeProvider });
  const apiClient = createScarnTreaty(createApp(appContext));
  const unique = crypto.randomUUID().slice(0, 8);
  const ownRepo = { id: 9001, fullName: `acme-${unique}/app` };
  const depRepo = { id: 9002, fullName: `acme-${unique}/lib` };
  const otherRepo = { id: 9003, fullName: `acme-${unique}/elsewhere` };
  let setup:
    | { projectId: UuidV7; ownerUserId: UuidV7; installationId: string }
    | undefined;

  const createProject = async (
    owner: { authHeaders: Record<string, string> },
    gitUrl: string,
  ) =>
    parseUuidV7(
      (
        await unwrapAsync(
          apiClient.api.projects.post(
            {
              name: "Git credential project",
              description: "Repo access tests",
              gitUrl,
            },
            { headers: { ...owner.authHeaders } },
          ),
        )
      ).id,
    );

  const seedInstallation = (
    installationId: string,
    grants: GitHubInstallationGrants | null,
    installedByUserId: UuidV7 | null = null,
  ) =>
    seedGitHubInstallation(appContext, {
      installationId,
      accountLogin: `acme-${unique}`,
      repos: [ownRepo, depRepo, otherRepo],
      grants,
      installedByUserId,
    });

  const linkIntegration = (
    projectId: UuidV7,
    installationId: string,
    repos: { id: number; fullName: string }[],
  ) => linkGitHubAppIntegration(appContext, projectId, installationId, repos);

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `git-credential-owner-${crypto.randomUUID()}@example.com`,
    });
    const projectId = await createProject(
      owner,
      `https://github.com/${ownRepo.fullName}.git`,
    );
    const installationId = `git-credential-${crypto.randomUUID()}`;
    await seedInstallation(installationId, CONTENTS_WRITE);
    await linkIntegration(projectId, installationId, [ownRepo, depRepo]);
    setup = {
      projectId,
      ownerUserId: parseUuidV7(owner.userId),
      installationId,
    };
  });

  const requireSetup = () => {
    if (!setup) throw new Error("Expected setup to complete");
    return setup;
  };

  const claimRun = async (grants: Grant[], claimedByUserId?: UuidV7) => {
    const { projectId, ownerUserId } = requireSetup();
    return await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: claimedByUserId ?? ownerUserId,
      grants,
      kind: "agent",
    });
  };

  const issue = (
    claim: { task: { id: string }; claimToken: string },
    request: { path: string; access: "read" | "write"; host?: string },
    fetchImpl: typeof fetch,
    overrides: Partial<IssueTaskRunGitCredentialDeps> = {},
  ) =>
    issueTaskRunGitCredential(
      claim.task.id,
      { claimToken: claim.claimToken, host: "github.com", ...request },
      {
        ...appContext,
        githubApp: { appId: "12345", privateKey },
        fetchImpl,
        timeProvider,
        ...overrides,
      },
    );

  const addMember = async (role: "read" | "write") => {
    const { projectId } = requireSetup();
    const member = await createTestUserAndSession({
      email: `git-credential-member-${crypto.randomUUID()}@example.com`,
    });
    const userId = parseUuidV7(member.userId);
    await getDb()
      .insert(projectMemberships)
      .values({ projectId, userId, role });
    return userId;
  };

  concurrentTest(
    "issues a read token for a covered repo, scoped to its id and contents:read",
    async () => {
      const github = fakeGitHub();
      const claim = await claimRun([]);
      const credential = await issue(
        claim,
        { path: `${depRepo.fullName}.git`, access: "read" },
        github.fetchImpl,
      );
      expect(credential).toEqual({
        username: "x-access-token",
        password: "ghs_minted",
        expiresAt: "2026-11-02T13:00:00.000Z",
      });
      expect(github.calls).toHaveLength(1);
      expect(github.calls[0]?.url).toContain(
        `/app/installations/${requireSetup().installationId}/access_tokens`,
      );
      expect(github.calls[0]?.body).toEqual({
        repository_ids: [depRepo.id],
        permissions: { contents: "read" },
      });
    },
  );

  concurrentTest(
    "issues contents:write for the project's own repo with the repo grant and code:write",
    async () => {
      const github = fakeGitHub();
      const claim = await claimRun([REPO_WRITE_GRANT]);
      await issue(
        claim,
        { path: `/${ownRepo.fullName.toUpperCase()}`, access: "write" },
        github.fetchImpl,
      );
      expect(github.calls[0]?.body).toEqual({
        repository_ids: [ownRepo.id],
        permissions: { contents: "write" },
      });
    },
  );

  concurrentTest("requires a live claim", async () => {
    const github = fakeGitHub();
    const claim = await claimRun([REPO_WRITE_GRANT]);
    await expectCoreError(
      issue(
        { ...claim, claimToken: "not-the-claim" },
        { path: ownRepo.fullName, access: "read" },
        github.fetchImpl,
      ),
      409,
    );
    expect(github.calls).toHaveLength(0);
  });

  concurrentTest("refuses a run whose lease has expired", async () => {
    const github = fakeGitHub();
    const claim = await claimRun([REPO_WRITE_GRANT]);
    const expired = issue(
      claim,
      { path: ownRepo.fullName, access: "read" },
      github.fetchImpl,
      { timeProvider: fixedTimeProvider(new Date(NOW.getTime() + 120_000)) },
    );
    await expectCoreError(expired, 409);
    expect(github.calls).toHaveLength(0);
  });

  concurrentTest(
    "a repo the project's integration doesn't cover is 404, even if the installation sees it",
    async () => {
      const github = fakeGitHub();
      const claim = await claimRun([]);
      await expectCoreError(
        issue(
          claim,
          { path: otherRepo.fullName, access: "read" },
          github.fetchImpl,
        ),
        404,
        "GIT_CREDENTIAL_REPO_NOT_COVERED",
      );
      expect(github.calls).toHaveLength(0);
    },
  );

  concurrentTest(
    "refuses write without the repo grant, and to a covered repo that isn't the project's own",
    async () => {
      const github = fakeGitHub();
      const [ungranted, granted] = [
        await claimRun([]),
        await claimRun([REPO_WRITE_GRANT]),
      ];
      for (const [claim, repo] of [
        [ungranted, ownRepo],
        [granted, depRepo],
      ] as const) {
        await expectCoreError(
          issue(
            claim,
            { path: repo.fullName, access: "write" },
            github.fetchImpl,
          ),
          403,
          "GIT_CREDENTIAL_WRITE_NOT_ALLOWED",
        );
      }
      expect(github.calls).toHaveLength(0);
    },
  );

  concurrentTest(
    "write stops on the next request once the claimer's role is lowered",
    async () => {
      const github = fakeGitHub();
      const { projectId } = requireSetup();
      const memberId = await addMember("write");
      const claim = await claimRun([REPO_WRITE_GRANT], memberId);
      await issue(
        claim,
        { path: ownRepo.fullName, access: "write" },
        github.fetchImpl,
      );
      expect(github.calls).toHaveLength(1);

      await getDb()
        .update(projectMemberships)
        .set({ role: "read" })
        .where(
          and(
            eq(projectMemberships.projectId, projectId),
            eq(projectMemberships.userId, memberId),
          ),
        );

      await expectCoreError(
        issue(
          claim,
          { path: ownRepo.fullName, access: "write" },
          github.fetchImpl,
        ),
        403,
      );
      expect(github.calls).toHaveLength(1);
    },
  );

  concurrentTest(
    "refuses write when the claimer may run the Task but doesn't hold code:write",
    async () => {
      const github = fakeGitHub();
      const claim = await claimRun([REPO_WRITE_GRANT]);
      const refused = issue(
        claim,
        { path: ownRepo.fullName, access: "write" },
        github.fetchImpl,
        {
          projectRepo: {
            load: (id, db) => appContext.projectRepo.load(id, db),
            loadAccess: () => Promise.resolve(null),
          },
        },
      );
      await expectCoreError(refused, 403, "GIT_CREDENTIAL_WRITE_NOT_ALLOWED");
      expect(github.calls).toHaveLength(0);
    },
  );

  concurrentTest(
    "uses only the project's own integration, never another project's or a user's installation",
    async () => {
      const github = fakeGitHub();
      const { ownerUserId } = requireSetup();
      const otherOwner = await createTestUserAndSession({
        email: `git-credential-other-${crypto.randomUUID()}@example.com`,
      });
      const otherProjectId = await createProject(
        otherOwner,
        `https://github.com/${otherRepo.fullName}.git`,
      );
      const foreignInstallation = `git-credential-foreign-${crypto.randomUUID()}`;
      await seedInstallation(foreignInstallation, CONTENTS_WRITE, ownerUserId);
      await linkIntegration(otherProjectId, foreignInstallation, [
        otherRepo,
        ownRepo,
      ]);

      const claim = await claimRun([]);
      await expectCoreError(
        issue(
          claim,
          { path: otherRepo.fullName, access: "read" },
          github.fetchImpl,
        ),
        404,
        "GIT_CREDENTIAL_REPO_NOT_COVERED",
      );
      await issue(
        claim,
        { path: ownRepo.fullName, access: "read" },
        github.fetchImpl,
      );
      expect(github.calls).toHaveLength(1);
      expect(github.calls[0]?.url).toContain(
        `/app/installations/${requireSetup().installationId}/access_tokens`,
      );
    },
  );

  concurrentTest(
    "an installation without the contents permission is 409",
    async () => {
      const github = fakeGitHub();
      const owner = await createTestUserAndSession({
        email: `git-credential-legacy-${crypto.randomUUID()}@example.com`,
      });
      const legacyRepo = { id: 9100, fullName: `legacy-${unique}/app` };
      const projectId = await createProject(
        owner,
        `https://github.com/${legacyRepo.fullName}.git`,
      );
      const installationId = `git-credential-legacy-${crypto.randomUUID()}`;
      await seedInstallation(installationId, {
        permissions: { issues: "write", metadata: "read" },
        events: ["issues"],
      });
      await linkIntegration(projectId, installationId, [legacyRepo]);
      const claim = await startClaimedScheduledRun(appContext, {
        projectId,
        claimedByUserId: parseUuidV7(owner.userId),
        grants: [REPO_WRITE_GRANT],
        kind: "agent",
      });

      for (const access of ["read", "write"] as const) {
        await expectCoreError(
          issue(claim, { path: legacyRepo.fullName, access }, github.fetchImpl),
          409,
          "GIT_CREDENTIAL_APP_PERMISSION_MISSING",
        );
      }
      expect(github.calls).toHaveLength(0);
    },
  );
});
