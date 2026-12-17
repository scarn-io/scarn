import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import type { GitHubAppCredentials } from "@scarn/core/integrations/github-ingest/application/resolve-github-access-token";
import { issueTaskRunGitCredential } from "@scarn/core/tasks/task-run/application/issue-task-run-git-credential";
import {
  issueTaskRunGitCredentialInputSchema,
  taskRunGitCredentialSchema,
} from "@scarn/core/tasks/task-run/contracts/task-run-git-credential-contracts";
import { getGitHubAppConfig } from "@scarn/identity";
import { apiErrorResponseSchema } from "../../contracts";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

export type TaskRunGitCredentialRouteDeps = {
  /** The Scarn GitHub App's credentials; null when it isn't configured. */
  getGitHubApp: () => GitHubAppCredentials | null;
  fetchImpl?: typeof fetch | undefined;
};

const configuredGitHubApp = (): GitHubAppCredentials | null => {
  const github = getGitHubAppConfig();
  return github?.privateKey
    ? { appId: github.appId, privateKey: github.privateKey }
    : null;
};

const defaultDeps: TaskRunGitCredentialRouteDeps = {
  getGitHubApp: configuredGitHubApp,
};

/**
 * The git credential a claimed run's credential helper asks for: a GitHub
 * App installation token for one repo, from the project's own GitHub App
 * integration. The claim token is the credential, so this takes no session.
 * The response holds a live token; it is never logged.
 */
export const createTaskRunGitCredentialRoutes = (
  appContext: AppContext,
  deps: TaskRunGitCredentialRouteDeps = defaultDeps,
) =>
  new Elysia().post(
    "/task-runs/:taskRunId/git-credentials",
    {
      params: taskRunIdParamsSchema,
      body: issueTaskRunGitCredentialInputSchema,
      response: responseSchemas({
        200: taskRunGitCredentialSchema,
        400: apiErrorResponseSchema,
        404: apiErrorResponseSchema,
        409: apiErrorResponseSchema,
        502: apiErrorResponseSchema,
        ...stdErrors,
      }),
      detail: {
        operationId: "issueTaskRunGitCredential",
        tags: ["TaskRuns"],
        description:
          "Issues a short-lived git credential (`username: x-access-token`, `password`, `expiresAt`) for one `github.com` repo, minted from the project's own GitHub App installation and scoped to that repo and Repository contents only. `access: \"write\"` is allowed only for the project's own repo, when the Task holds the repo grant and the claiming user holds `code:write`; else 403 `GIT_CREDENTIAL_WRITE_NOT_ALLOWED`. A repo the project's GitHub App integration doesn't cover is 404 `GIT_CREDENTIAL_REPO_NOT_COVERED`; an installation not yet granted the contents permission is 409 `GIT_CREDENTIAL_APP_PERMISSION_MISSING`; a host other than `github.com` is 422 `GIT_CREDENTIAL_HOST_UNSUPPORTED`; a server without the GitHub App configured is 400 `GITHUB_APP_NOT_CONFIGURED`; a failed GitHub request is 502 `GITHUB_REQUEST_FAILED`. Authorized by the claim token alone; no session.",
      },
    },
    async ({ params, body }) =>
      await issueTaskRunGitCredential(
        taskRunIdParamsSchema.parse(params).taskRunId,
        issueTaskRunGitCredentialInputSchema.parse(body),
        {
          taskRunRepo: appContext.taskRunRepo,
          projectRepo: appContext.projectRepo,
          projectIntegrationRepo: appContext.projectIntegrationRepo,
          githubInstallationRepo: appContext.githubInstallationRepo,
          createUserAuthorizationService:
            appContext.createUserAuthorizationService,
          timeProvider: appContext.timeProvider,
          githubApp: deps.getGitHubApp(),
          fetchImpl: deps.fetchImpl,
        },
      ),
  );
