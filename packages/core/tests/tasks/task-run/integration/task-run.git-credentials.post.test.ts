import { beforeAll, describe, expect } from "bun:test";
import { Elysia } from "elysia";
import { createApp } from "@scarn/api/app";
import { apiErrorHandler } from "@scarn/api/http/error-handler";
import { createTaskRunGitCredentialRoutes } from "@scarn/api/http/routes/task-run-git-credentials";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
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
  fakeGitHub,
  linkGitHubAppIntegration,
  seedGitHubInstallation,
} from "./issue-task-run-git-credential-test-support";

/** `POST /task-runs/:taskRunId/git-credentials`. */
describe("task run git credentials route", () => {
  const appContext = createAppContext({
    timeProvider: fixedTimeProvider(NOW),
  });
  const apiClient = createScarnTreaty(createApp(appContext));
  const unique = crypto.randomUUID().slice(0, 8);
  const ownRepo = { id: 9201, fullName: `route-${unique}/app` };
  const legacyRepo = { id: 9202, fullName: `route-${unique}/legacy` };
  const legacyOwnRepo = { id: 9203, fullName: `route-legacy-${unique}/app` };
  let setup:
    | { projectId: UuidV7; legacyProjectId: UuidV7; ownerUserId: UuidV7 }
    | undefined;

  const buildApp = (options: {
    githubApp?: { appId: string; privateKey: string } | null;
    fetchImpl?: typeof fetch;
  }) =>
    new Elysia()
      .onError((context) => apiErrorHandler(context))
      .use(
        createTaskRunGitCredentialRoutes(appContext, {
          getGitHubApp: () =>
            options.githubApp === undefined
              ? { appId: "12345", privateKey }
              : options.githubApp,
          fetchImpl: options.fetchImpl,
        }),
      );

  const post = (
    app: ReturnType<typeof buildApp>,
    taskRunId: string,
    body: Record<string, unknown>,
  ) =>
    app.handle(
      new Request(`http://localhost/task-runs/${taskRunId}/git-credentials`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  const createProject = async (
    owner: { authHeaders: Record<string, string> },
    gitUrl: string,
  ) =>
    parseUuidV7(
      (
        await unwrapAsync(
          apiClient.api.projects.post(
            { name: "Git credential route", description: "Route tests", gitUrl },
            { headers: { ...owner.authHeaders } },
          ),
        )
      ).id,
    );

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `git-credential-route-${crypto.randomUUID()}@example.com`,
    });
    const projectId = await createProject(
      owner,
      `https://github.com/${ownRepo.fullName}.git`,
    );
    const installationId = `git-credential-route-${crypto.randomUUID()}`;
    await seedGitHubInstallation(appContext, {
      installationId,
      accountLogin: `route-${unique}`,
      repos: [ownRepo],
      grants: CONTENTS_WRITE,
      installedByUserId: null,
    });
    await linkGitHubAppIntegration(appContext, projectId, installationId, [
      ownRepo,
    ]);

    const legacyProjectId = await createProject(
      owner,
      `https://github.com/${legacyOwnRepo.fullName}.git`,
    );
    const legacyInstallationId = `git-credential-route-legacy-${crypto.randomUUID()}`;
    await seedGitHubInstallation(appContext, {
      installationId: legacyInstallationId,
      accountLogin: `route-legacy-${unique}`,
      repos: [legacyOwnRepo, legacyRepo],
      grants: { permissions: { issues: "write" }, events: ["issues"] },
      installedByUserId: null,
    });
    await linkGitHubAppIntegration(
      appContext,
      legacyProjectId,
      legacyInstallationId,
      [legacyOwnRepo],
    );

    setup = {
      projectId,
      legacyProjectId,
      ownerUserId: parseUuidV7(owner.userId),
    };
  });

  const requireSetup = () => {
    if (!setup) throw new Error("Expected setup to complete");
    return setup;
  };

  const claimRun = async (grants: Grant[], projectId?: UuidV7) =>
    await startClaimedScheduledRun(appContext, {
      projectId: projectId ?? requireSetup().projectId,
      claimedByUserId: requireSetup().ownerUserId,
      grants,
      kind: "agent",
    });

  concurrentTest("returns the minted credential for the claim", async () => {
    const github = fakeGitHub();
    const claim = await claimRun([REPO_WRITE_GRANT]);
    const response = await post(
      buildApp({ fetchImpl: github.fetchImpl }),
      claim.task.id,
      {
        claimToken: claim.claimToken,
        host: "github.com",
        path: `${ownRepo.fullName}.git`,
        access: "write",
      },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      username: "x-access-token",
      password: "ghs_minted",
      expiresAt: "2026-11-02T13:00:00.000Z",
    });
    expect(github.calls[0]?.body).toEqual({
      repository_ids: [ownRepo.id],
      permissions: { contents: "write" },
    });
  });

  concurrentTest("requires the run's claim token", async () => {
    const github = fakeGitHub();
    const app = buildApp({ fetchImpl: github.fetchImpl });
    const claim = await claimRun([]);
    const request = {
      host: "github.com",
      path: ownRepo.fullName,
      access: "read",
    };

    expect((await post(app, claim.task.id, request)).status).toBe(422);
    expect(
      (await post(app, claim.task.id, { ...request, claimToken: "nope" }))
        .status,
    ).toBe(409);
    expect(github.calls).toHaveLength(0);
  });

  concurrentTest("maps refusals to their statuses and codes", async () => {
    const github = fakeGitHub();
    const app = buildApp({ fetchImpl: github.fetchImpl });
    const claim = await claimRun([]);
    const legacyClaim = await claimRun([], requireSetup().legacyProjectId);
    const failingGitHub = (() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: "boom" }), { status: 500 }),
      )) as unknown as typeof fetch;
    const base = {
      claimToken: claim.claimToken,
      host: "github.com",
      path: ownRepo.fullName,
      access: "read",
    };

    const cases = [
      [app, claim.task.id, { ...base, path: legacyRepo.fullName }, 404, "GIT_CREDENTIAL_REPO_NOT_COVERED"],
      [app, claim.task.id, { ...base, access: "write" }, 403, "GIT_CREDENTIAL_WRITE_NOT_ALLOWED"],
      [app, legacyClaim.task.id, { ...base, claimToken: legacyClaim.claimToken, path: legacyOwnRepo.fullName }, 409, "GIT_CREDENTIAL_APP_PERMISSION_MISSING"],
      [app, claim.task.id, { ...base, host: "gitlab.com" }, 422, "GIT_CREDENTIAL_HOST_UNSUPPORTED"],
      [buildApp({ githubApp: null }), claim.task.id, base, 400, "GITHUB_APP_NOT_CONFIGURED"],
      [buildApp({ fetchImpl: failingGitHub }), claim.task.id, base, 502, "GITHUB_REQUEST_FAILED"],
    ] as const;

    for (const [caseApp, taskRunId, body, status, code] of cases) {
      const response = await post(caseApp, taskRunId, body);
      expect({
        status: response.status,
        body: (await response.json()) as unknown,
      }).toMatchObject({
        status,
        body: { code },
      });
    }
    expect(github.calls).toHaveLength(0);
  });
});
