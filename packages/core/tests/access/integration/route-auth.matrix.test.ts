/* eslint-disable max-lines -- one table row per mounted route */
import { beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@/common/contracts/uuid-v7";
import type { ProjectContract } from "@/projects/project/contracts/project-contracts";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import { createScarnTreaty } from "tests/treaty";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import { claimStep } from "tests/tasks/task-run/integration/task-run-logs-test-support";
import { projectAutomationDocument } from "tests/pipeline-definitions/automation/integration/automation-test-support";
import {
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";

/**
 * The generic auth gate of every session-authenticated route, in one table:
 * a request without a session is refused, and a signed-in user who is not a
 * member of the private project is refused (403, or 404 where the route hides
 * whether the resource exists). Endpoint-specific rules (roles, visibility,
 * grant scopes) stay with each endpoint's own tests.
 *
 * Every route mounted on the app must be in `matrix` or `exempt`, so a new
 * route can't skip this check.
 */

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Fixture = {
  owner: ProjectSecretsTestUser;
  outsider: ProjectSecretsTestUser;
  project: ProjectContract;
  /** Values substituted for the route template's `:params`. */
  params: Record<string, string> & {
    workItemId: string;
    otherWorkItemId: string;
    stepDefinitionId: string;
    pipelineDefinitionId: string;
    pipelineExecutionId: string;
    taskRunId: string;
    taskId: string;
  };
  claimToken: string;
};

type MatrixEntry = {
  method: Method;
  /** The route template exactly as mounted, e.g. `/api/projects/:projectId`. */
  path: string;
  body?: (fixture: Fixture) => unknown;
  query?: (fixture: Fixture) => Record<string, string>;
  /** Status without a session. */
  anonymous?: number;
  /**
   * Status for a signed-in non-member of the private project, or `null` for a
   * route any signed-in user may call (only the 401 is asserted).
   */
  outsider: number | null;
};

const LOOPBACK_REDIRECT = "http://127.0.0.1:53682/callback";

const claim = (f: Fixture) => ({ claimToken: f.claimToken });

const workItemPayload = (f: Fixture) => ({
  projectId: f.project.id,
  platform: "github",
  platformId: `matrix-${crypto.randomUUID()}`,
  platformKey: `#matrix-${crypto.randomUUID()}`,
  url: "https://github.com/example/repo/issues/1",
  title: "Matrix work item",
  description: "Seeded by the route auth matrix",
  sourceCreatedAt: null,
  sourceUpdatedAt: null,
  fields: {},
});

const route = (
  method: Method,
  path: string,
  outsider: number | null,
  options: Pick<MatrixEntry, "body" | "query" | "anonymous"> = {},
): MatrixEntry => ({ method, path, outsider, ...options });

const matrix: readonly MatrixEntry[] = [
  // Projects
  route("GET", "/api/projects", null),
  route("POST", "/api/projects", null, {
    body: () => ({
      name: `Matrix ${crypto.randomUUID()}`,
      description: null,
      gitUrl: "https://github.com/example/matrix.git",
    }),
  }),
  route("GET", "/api/projects/resolve", 403, {
    query: (f) => ({ username: f.owner.username, slug: f.project.slug }),
  }),
  route("POST", "/api/projects/repo-check", null, {
    body: () => ({ gitUrl: "https://github.com/example/matrix.git" }),
  }),
  route("POST", "/api/projects/issue-tracker-check", null, {
    body: () => ({
      gitUrl: "https://github.com/example/matrix.git",
      issueTracker: {
        type: "github_token",
        credential: { secretId: createUuidV7() },
      },
    }),
  }),
  route("GET", "/api/projects/:projectId", 403),
  route("GET", "/api/projects/:projectId/members", 403),
  route("PUT", "/api/projects/:projectId/members/:userId/role", 403, {
    body: () => ({ role: "read" }),
  }),
  route("GET", "/api/projects/:projectId/chat-defaults", 403),
  route("PATCH", "/api/projects/:projectId/chat-defaults", 403, {
    body: () => ({ chatDefaults: null }),
  }),
  route("GET", "/api/projects/:projectId/work-items", 403),
  route("GET", "/api/projects/:projectId/work-item-field-options", 403),
  route("GET", "/api/projects/:projectId/work-item-labels", 403),
  route("GET", "/api/projects/:projectId/work-item-statuses", 403),
  route("POST", "/api/projects/:projectId/work-signal-token", 403),
  route("GET", "/api/projects/:projectId/setup-status", 404),

  // Project invites
  route("GET", "/api/projects/:projectId/invites", 403),
  route("POST", "/api/projects/:projectId/invites", 403, {
    body: () => ({ role: "read", restriction: "any_authenticated_user" }),
  }),
  route("POST", "/api/projects/:projectId/invites/:inviteId/revoke", 403),
  route("POST", "/api/project-invites/:token/accept", null),

  // Step definitions and pipeline definitions
  route("GET", "/api/step-definitions", 403, {
    query: (f) => ({ projectId: f.project.id }),
  }),
  route("POST", "/api/step-definitions", 403, {
    body: (f) => buildAgentStepDefinitionPayload(parseUuidV7(f.project.id)),
  }),
  route("PUT", "/api/step-definitions", 403, {
    body: (f) => buildAgentStepDefinitionPayload(parseUuidV7(f.project.id)),
  }),
  route("GET", "/api/step-definitions/:stepDefinitionId", 403),
  route("PUT", "/api/step-definitions/:stepDefinitionId/archive", 403),
  route("POST", "/api/pipeline-definitions", 403, {
    body: (f) => {
      const document = singleStepPipelineDocument(
        `matrix-${crypto.randomUUID()}`,
        "matrix-step",
      );
      return {
        projectId: f.project.id,
        key: document.key,
        name: "Matrix",
        document,
      };
    },
  }),
  route("GET", "/api/projects/:projectId/pipeline-definitions", 403),
  route(
    "GET",
    "/api/projects/:projectId/pipeline-definitions/live-counts",
    403,
  ),
  route("GET", "/api/pipeline-definitions/:pipelineDefinitionId", 403),
  route("GET", "/api/pipeline-definitions/:pipelineDefinitionId/versions", 403),
  route(
    "GET",
    "/api/pipeline-definitions/:pipelineDefinitionId/versions/:version",
    403,
  ),
  route(
    "GET",
    "/api/pipeline-definitions/:pipelineDefinitionId/versions/:version/step-summaries",
    403,
  ),
  route(
    "POST",
    "/api/pipeline-definitions/:pipelineDefinitionId/versions",
    403,
    {
      body: () => ({
        document: singleStepPipelineDocument("matrix", "matrix-step"),
      }),
    },
  ),
  route(
    "PUT",
    "/api/pipeline-definitions/:pipelineDefinitionId/versions/:version/activate",
    403,
  ),
  route("PUT", "/api/pipeline-definitions/:pipelineDefinitionId/archive", 403),
  route(
    "PUT",
    "/api/pipeline-definitions/:pipelineDefinitionId/unarchive",
    403,
  ),

  // Automations
  route("GET", "/api/projects/:projectId/automations", 403),
  route("PUT", "/api/projects/:projectId/automations/:key", 403, {
    body: () => ({ document: projectAutomationDocument("matrix", []) }),
  }),
  route("POST", "/api/projects/:projectId/automations/:key/enable", 403),
  route("POST", "/api/projects/:projectId/automations/:key/disable", 403),
  route(
    "POST",
    "/api/projects/:projectId/automations/:key/schedules/:ruleKey/runs",
    403,
  ),
  // Builder
  route("GET", "/api/projects/:projectId/library", 403),
  route(
    "POST",
    "/api/projects/:projectId/builder/sessions/:sessionId/drafts",
    403,
    { body: () => ({ steps: [] }) },
  ),
  route(
    "POST",
    "/api/projects/:projectId/builder/sessions/:sessionId/save",
    403,
  ),
  route("POST", "/api/projects/:projectId/setups", 403, {
    body: () => ({
      entryRef: "scarn/bug-repro",
      options: {},
      baseKey: `matrix-${crypto.randomUUID().slice(0, 8)}`,
    }),
  }),
  route("GET", "/api/projects/:projectId/setups/:setupId", 403),
  route("GET", "/api/projects/:projectId/setups/by-key/:key", 403),
  route("GET", "/api/projects/:projectId/setups/:setupId/code", 403),
  route("POST", "/api/projects/:projectId/setups/:setupId/reconfigure", 403, {
    body: () => ({ options: {} }),
  }),
  route("POST", "/api/projects/:projectId/setups/:setupId/upgrade", 403),
  route("DELETE", "/api/projects/:projectId/setups/:setupId", 403),
  route(
    "GET",
    "/api/projects/:projectId/builder/sessions/:sessionId/drafts/latest",
    403,
  ),
  route(
    "GET",
    "/api/projects/:projectId/builder/sessions/:sessionId/drafts",
    403,
  ),
  route(
    "GET",
    "/api/projects/:projectId/builder/sessions/:sessionId/drafts/:number",
    403,
  ),
  route("POST", "/api/projects/:projectId/builder/conversations", 403, {
    body: () => ({ body: "matrix" }),
  }),

  route("GET", "/api/work-items/:workItemId/automations", 403),
  route("POST", "/api/work-items/:workItemId/automations/:key", 403),
  route("DELETE", "/api/work-items/:workItemId/automations/:key", 403),

  // Tasks
  route("POST", "/api/tasks", 403, {
    body: (f) => ({
      projectId: f.project.id,
      workItemId: f.params.workItemId,
      stepDefinitionId: f.params.stepDefinitionId,
      stepDefinitionVersion: 1,
      inputJson: {},
      executionTimeoutSeconds: 300,
    }),
  }),
  route("GET", "/api/projects/:projectId/tasks", 403),
  route("GET", "/api/tasks/:taskId", 403),
  route("GET", "/api/tasks/:taskId/runs", 403),
  route("POST", "/api/tasks/:taskId/cancel", 403),
  route("POST", "/api/tasks/:taskId/finish", 403),
  route("POST", "/api/tasks/:taskId/retry", 403, {
    body: (f) => ({ expectedLatestRunId: f.params.taskRunId }),
  }),
  route("GET", "/api/tasks/:taskId/grant-requests", 403),
  route("POST", "/api/task-grant-requests/:grantRequestId/decision", 404, {
    body: () => ({ approved: [] }),
  }),
  route(
    "GET",
    "/api/projects/:projectId/tasks/:taskId/concurrency-groups",
    403,
  ),

  // Task runs: reads
  route("GET", "/api/task-runs", 403, {
    query: (f) => ({ projectId: f.project.id }),
  }),
  route("GET", "/api/task-runs/:taskRunId", 403),
  route("GET", "/api/task-runs/:taskRunId/logs", 403),
  route("GET", "/api/task-runs/:taskRunId/logs/archive", 403),
  route("GET", "/api/task-runs/:taskRunId/log-feed-token", 403),
  route("GET", "/api/task-runs/:taskRunId/artifacts", 403),
  route(
    "GET",
    "/api/task-runs/:taskRunId/artifacts/:artifactId/download-url",
    403,
  ),
  route("GET", "/api/task-runs/:taskRunId/artifact-bundles", 403),
  route("GET", "/api/task-runs/:taskRunId/artifact-bundles/:bundleId", 403),
  route("GET", "/api/task-runs/:taskRunId/artifact-failures", 403),

  // Task runs: the worker's claim-token writes (the session is still required)
  route("POST", "/api/task-runs/claims", 403, {
    body: (f) => ({
      projectId: f.project.id,
      workerId: "matrix-worker",
      batchSize: 1,
      leaseDurationSeconds: 30,
    }),
  }),
  route("PUT", "/api/task-runs/:taskRunId/heartbeat", 403, { body: claim }),
  route("PUT", "/api/task-runs/:taskRunId/runtime-ready", 403, {
    body: claim,
  }),
  route("PUT", "/api/task-runs/:taskRunId/running", 403),
  route("POST", "/api/task-runs/:taskRunId/base-commit", 403, {
    body: (f) => ({ ...claim(f), baseCommit: "a".repeat(40) }),
  }),
  route("POST", "/api/task-runs/:taskRunId/worker-context", 403, {
    body: claim,
  }),
  route("POST", "/api/task-runs/:taskRunId/completions", 403, {
    body: (f) => ({
      ...claim(f),
      status: "failed",
      resultJson: null,
      errorJson: { message: "matrix" },
    }),
  }),
  route("POST", "/api/task-runs/:taskRunId/yields", 403, {
    body: (f) => ({ ...claim(f), message: "matrix" }),
  }),
  route("POST", "/api/task-runs/:taskRunId/logs", 403, {
    body: (f) => ({
      ...claim(f),
      lines: [
        {
          seq: 0,
          stream: "worker",
          ts: new Date().toISOString(),
          content: "matrix",
          level: "info",
        },
      ],
    }),
  }),
  route("POST", "/api/task-runs/:taskRunId/log-feed-token", 403, {
    body: claim,
  }),
  route("POST", "/api/task-runs/:taskRunId/session-upload-url", 403, {
    body: claim,
  }),
  route("POST", "/api/task-runs/:taskRunId/artifact-upload-url", 403, {
    body: (f) => ({ ...claim(f), relativeStorePath: "matrix.txt" }),
  }),
  route("POST", "/api/task-runs/:taskRunId/artifacts", 403, {
    body: (f) => ({
      ...claim(f),
      objectKey: "matrix",
      relativeStorePath: "matrix.txt",
      sizeBytes: 1,
    }),
  }),
  route("POST", "/api/task-runs/:taskRunId/artifact-bundles", 403, {
    body: (f) => ({ ...claim(f), name: "matrix", rootPath: "matrix" }),
  }),
  route(
    "POST",
    "/api/task-runs/:taskRunId/artifact-bundles/:bundleId/finalize",
    403,
    {
      body: (f) => ({
        ...claim(f),
        manifest: [{ path: "matrix.txt", sizeBytes: 1 }],
      }),
    },
  ),
  route("POST", "/api/task-runs/:taskRunId/artifact-failures", 403, {
    body: (f) => ({
      ...claim(f),
      relativeStorePath: "matrix.txt",
      attemptedSizeBytes: 1,
      errorCode: "MATRIX",
      errorMessage: "matrix",
    }),
  }),
  route("POST", "/api/task-runs/:taskRunId/environment", 403, {
    body: (f) => ({ ...claim(f), secretNames: ["MATRIX"] }),
  }),
  route("POST", "/api/task-runs/:taskRunId/managed-launch", 403, {
    body: (f) => ({ ...claim(f), entries: {}, remotesWithoutAuth: {} }),
  }),

  // Pipeline executions
  route("GET", "/api/pipeline-executions", 403, {
    query: (f) => ({ projectId: f.project.id }),
  }),
  route("GET", "/api/pipeline-executions/count", 403, {
    query: (f) => ({ projectId: f.project.id }),
  }),
  route("POST", "/api/pipeline-executions", 403, {
    body: (f) => ({
      projectId: f.project.id,
      workItemId: f.params.workItemId,
      pipelineDefinitionId: f.params.pipelineDefinitionId,
    }),
  }),
  route("GET", "/api/pipeline-executions/:pipelineExecutionId", 403),
  route("PUT", "/api/pipeline-executions/:pipelineExecutionId/cancel", 403),
  route("PUT", "/api/pipeline-executions/batch/cancel", 403, {
    body: (f) => ({ input: [f.params.pipelineExecutionId] }),
  }),
  route(
    "GET",
    "/api/pipeline-executions/:pipelineExecutionId/visits/:visitId/thread",
    403,
  ),
  route(
    "POST",
    "/api/pipeline-executions/:pipelineExecutionId/visits/:visitId/rerun",
    403,
  ),
  route(
    "POST",
    "/api/pipeline-executions/:pipelineExecutionId/visits/:visitId/route",
    403,
    { body: () => ({ routes: [], reason: "matrix" }) },
  ),
  route(
    "POST",
    "/api/pipeline-executions/:pipelineExecutionId/visits/:visitId/messages",
    403,
    { body: () => ({ body: "matrix" }) },
  ),
  route(
    "POST",
    "/api/pipeline-executions/:pipelineExecutionId/visits/:visitId/decision",
    403,
    { body: () => ({ action: "approve" }) },
  ),
  route(
    "POST",
    "/api/pipeline-executions/:pipelineExecutionId/questions/:questionId/answer",
    404,
    { body: () => ({ body: "matrix" }) },
  ),
  route("GET", "/api/projects/:projectId/runs", 403),
  route("GET", "/api/projects/:projectId/runs/:type/:id", 403),

  // Conversations
  route("GET", "/api/projects/:projectId/conversations", 403),
  route("POST", "/api/projects/:projectId/conversations", 403, {
    body: () => ({ body: "matrix" }),
  }),
  route("GET", "/api/conversations/:conversationId", 403),
  route("DELETE", "/api/conversations/:conversationId", 403),
  route("POST", "/api/conversations/:conversationId/messages", 403, {
    body: () => ({ body: "matrix" }),
  }),
  route("POST", "/api/conversations/:conversationId/retry", 403, {
    body: () => ({ expectedLatestRunId: createUuidV7() }),
  }),
  route("GET", "/api/work-items/:workItemId/conversations", 403),

  // Work items
  route("POST", "/api/work-items", 403, { body: workItemPayload }),
  route("PUT", "/api/work-items", 403, { body: workItemPayload }),
  route("POST", "/api/work-items/batch", 403, {
    body: (f) => [workItemPayload(f)],
  }),
  route("PUT", "/api/work-items/batch", 403, {
    body: (f) => [workItemPayload(f)],
  }),
  route("DELETE", "/api/work-items/batch", 403, {
    body: (f) => ({ input: [f.params.workItemId] }),
  }),
  route("GET", "/api/work-items/:workItemId", 403),
  route("PATCH", "/api/work-items/:workItemId", 403, {
    body: () => ({ title: "Matrix" }),
  }),
  route("DELETE", "/api/work-items/:workItemId", 403),
  route("GET", "/api/work-items/:workItemId/children", 403),
  route("GET", "/api/work-items/:workItemId/activity", 403),
  route("GET", "/api/work-items/:workItemId/questions", 403),
  route("GET", "/api/work-items/:workItemId/decision-waits", 403),
  route("PATCH", "/api/work-items/:workItemId/labels", 403, {
    body: () => ({ add: ["matrix"] }),
  }),
  route("PATCH", "/api/work-items/:workItemId/parent", 403, {
    body: () => ({ parentWorkItemId: null }),
  }),
  route("PUT", "/api/work-items/:workItemId/state", 403, {
    body: () => ({ state: "open" }),
  }),

  // Work item comments, drafts and blocks
  route("GET", "/api/work-item-comments", 403, {
    query: (f) => ({ workItemId: f.params.workItemId }),
  }),
  route("POST", "/api/work-item-comments", 403, {
    body: (f) => ({ workItemId: f.params.workItemId, body: "matrix" }),
  }),
  route("PATCH", "/api/work-item-comments/:commentId", 404, {
    body: () => ({ body: "matrix" }),
  }),
  route("DELETE", "/api/work-item-comments/:commentId", 404),
  route("POST", "/api/work-item-comments/:commentId/pin", 404, {
    body: () => ({ isPinned: true }),
  }),
  route("GET", "/api/work-item-comment-drafts", 403, {
    query: (f) => ({ workItemId: f.params.workItemId }),
  }),
  route("POST", "/api/work-item-comment-drafts/:notificationId/approve", 404, {
    body: () => ({ body: "matrix" }),
  }),
  route("POST", "/api/work-item-comment-drafts/:notificationId/reject", 404),
  route("GET", "/api/work-item-blocks", 403, {
    query: (f) => ({ workItemId: f.params.workItemId }),
  }),
  route("POST", "/api/work-item-blocks", 403, {
    body: (f) => ({
      blockedWorkItemId: f.params.workItemId,
      blockingWorkItemId: f.params.otherWorkItemId,
    }),
  }),
  route("DELETE", "/api/work-item-blocks/:blockId", 404),

  // Project artifacts
  route("GET", "/api/projects/:projectId/artifacts", 403),
  route("GET", "/api/projects/:projectId/artifacts/:artifactId", 403),
  route("DELETE", "/api/projects/:projectId/artifacts/:artifactId", 403),
  route("DELETE", "/api/projects/:projectId/artifacts/batch", 403, {
    body: () => ({ input: [createUuidV7()] }),
  }),
  route("GET", "/api/projects/:projectId/artifact-bundles/:bundleId", 403),
  route("GET", "/api/projects/:projectId/artifact-shares", 403),
  route(
    "GET",
    "/api/projects/:projectId/artifact-bundles/:bundleId/share",
    403,
  ),
  route(
    "POST",
    "/api/projects/:projectId/artifact-bundles/:bundleId/share",
    403,
  ),
  route(
    "DELETE",
    "/api/projects/:projectId/artifact-bundles/:bundleId/share",
    403,
  ),
  route(
    "POST",
    "/api/projects/:projectId/artifact-bundles/:bundleId/preview",
    403,
  ),

  // Notifications and inbox
  route("GET", "/api/projects/:projectId/notifications", 403),
  route("GET", "/api/projects/:projectId/notifications/:notificationId", 403),
  route(
    "POST",
    "/api/projects/:projectId/notifications/:notificationId/dismiss",
    403,
  ),
  route(
    "POST",
    "/api/projects/:projectId/notifications/:notificationId/respond",
    403,
    { body: () => ({ answer: "matrix" }) },
  ),
  route("GET", "/api/projects/:projectId/inbox/waits", 403),
  route("GET", "/api/projects/:projectId/inbox/summary", 403),

  // Integrations
  route("GET", "/api/projects/:projectId/integrations", 403),
  route("GET", "/api/projects/:projectId/deliveries", 404),
  route("GET", "/api/projects/:projectId/integrations/readiness", 404),
  route("POST", "/api/projects/:projectId/integrations", 403),
  route(
    "POST",
    "/api/projects/:projectId/integrations/:integrationId/sync",
    403,
  ),
  route("DELETE", "/api/projects/:projectId/integrations/:integrationId", 403),
  route("GET", "/api/projects/:projectId/integrations/slack/channels", 403),
  route(
    "GET",
    "/api/projects/:projectId/integrations/:integrationId/slack",
    403,
  ),
  route(
    "PATCH",
    "/api/projects/:projectId/integrations/:integrationId/slack",
    403,
    { body: () => ({ channels: [] }) },
  ),
  route("GET", "/api/integrations/github/repos", null),
  route(
    "POST",
    "/api/integrations/github/installations/:installationId/refresh",
    null,
  ),

  // Secrets, environments, concurrency groups
  route("GET", "/api/me/secrets", null),
  route("POST", "/api/me/secrets", null, {
    body: () => ({
      kind: "jira_api_key",
      name: "Matrix",
      email: "matrix@example.com",
      value: "matrix",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }),
  }),
  route("PATCH", "/api/me/secrets/:secretId", null, {
    body: () => ({ name: "Matrix" }),
  }),
  route("DELETE", "/api/me/secrets/:secretId", null),
  route("GET", "/api/projects/:projectId/secrets", 403),
  route("POST", "/api/projects/:projectId/secrets", 403, {
    body: () => ({ name: "MATRIX", value: "matrix" }),
  }),
  route("PATCH", "/api/projects/:projectId/secrets/:secretId", 403, {
    body: () => ({ name: "MATRIX_RENAMED" }),
  }),
  route("DELETE", "/api/projects/:projectId/secrets/:secretId", 403),
  route("GET", "/api/projects/:projectId/secret-usages", 403),
  route("GET", "/api/projects/:projectId/environments", 403),
  route("GET", "/api/projects/:projectId/environment-overview", 403),
  route("GET", "/api/projects/:projectId/environments/:name", 403),
  route("PUT", "/api/projects/:projectId/environments/:name", 403, {
    body: () => ({ content: {} }),
  }),
  route("DELETE", "/api/projects/:projectId/environments/:name", 403),
  route("GET", "/api/projects/:projectId/concurrency-groups", 403),
  route("PUT", "/api/projects/:projectId/concurrency-groups/:key", 403, {
    body: () => ({ max: 1, waiting: 0 }),
  }),
  route("DELETE", "/api/projects/:projectId/concurrency-groups/:key", 403),
  route("GET", "/api/projects/:projectId/store", 403, {
    query: () => ({ namespace: "matrix" }),
  }),
  route("GET", "/api/projects/:projectId/store/namespaces", 403),
  route("GET", "/api/projects/:projectId/store/usage", 403),
  route("GET", "/api/projects/:projectId/store/:namespace/:key", 403),
  route("PUT", "/api/projects/:projectId/store/:namespace/:key", 403, {
    body: () => ({ value: 1 }),
  }),
  route("DELETE", "/api/projects/:projectId/store/:namespace/:key", 403),
  route("POST", "/api/projects/:projectId/store/:namespace/writes", 403, {
    body: () => ({ set: { matrix: { value: 1 } } }),
  }),
  route("GET", "/api/projects/:projectId/files", 403),
  route("GET", "/api/projects/:projectId/files/item", 403, {
    query: () => ({ path: "/matrix.txt" }),
  }),
  route("GET", "/api/projects/:projectId/files/download-url", 403, {
    query: () => ({ path: "/matrix.txt" }),
  }),
  route("POST", "/api/projects/:projectId/files/uploads", 403, {
    body: () => ({ path: "/matrix.txt", sizeBytes: 1 }),
  }),
  route(
    "POST",
    "/api/projects/:projectId/files/uploads/:uploadId/record",
    404,
    { body: () => ({ sizeBytes: 1 }) },
  ),
  route("POST", "/api/projects/:projectId/files/moves", 403, {
    body: () => ({ from: "/matrix.txt", to: "/moved.txt" }),
  }),
  route("POST", "/api/projects/:projectId/files/deletes", 403, {
    body: () => ({ paths: ["/matrix.txt"] }),
  }),
  route("POST", "/api/projects/:projectId/files/saves", 403, {
    body: () => ({
      artifactId: "01900000-0000-7000-8000-000000000000",
      destination: "/saved.txt",
    }),
  }),
  route("GET", "/api/projects/:projectId/files/usage", 403),
  route("GET", "/api/projects/:projectId/run-outputs", 403),
  route("GET", "/api/projects/:projectId/files/search", 403, {
    query: () => ({ q: "report" }),
  }),

  // Managed MCP connections hide the project from non-members (404); an
  // attempt's completion is gated by its completion secret.
  route("GET", "/api/projects/:projectId/mcp-connections", 404, {
    anonymous: 404,
  }),
  route("GET", "/api/projects/:projectId/mcp-connection-presets", 404, {
    anonymous: 404,
  }),
  route("GET", "/api/projects/:projectId/connectors", 404, {
    anonymous: 404,
  }),
  route("PUT", "/api/projects/:projectId/connectors", 403, {
    body: () => ({ connectors: [] }),
  }),
  route("GET", "/api/projects/:projectId/mcp-connections/:connectionId", 404, {
    anonymous: 404,
  }),
  route(
    "GET",
    "/api/projects/:projectId/mcp-connections/:connectionId/usage",
    404,
    { anonymous: 404 },
  ),
  route(
    "GET",
    "/api/projects/:projectId/mcp-connections/:connectionId/tools",
    404,
    { anonymous: 404 },
  ),
  route(
    "GET",
    "/api/projects/:projectId/mcp-connections/:connectionId/definition-change",
    404,
    { anonymous: 404 },
  ),
  route("POST", "/api/projects/:projectId/mcp-connections", 404, {
    body: () => ({ preset: "notion" }),
  }),
  route("POST", "/api/projects/:projectId/mcp-connections/probe", 404, {
    body: () => ({ resource: "https://mcp.example.com/mcp" }),
  }),
  route("POST", "/api/projects/:projectId/mcp-connections/loopback", 404, {
    body: () => ({ preset: "notion", redirectUri: LOOPBACK_REDIRECT }),
  }),
  route(
    "PUT",
    "/api/projects/:projectId/connectors/:connectorId/key-connection",
    404,
    {
      body: () => ({
        method: "token",
        fields: { token: { project: "DD_TOKEN" } },
      }),
    },
  ),
  route(
    "PUT",
    "/api/projects/:projectId/connectors/:connectorId/key-connection/cli",
    404,
    {
      body: () => ({
        method: "token",
        fields: { token: { project: "DD_TOKEN" } },
      }),
    },
  ),
  route("PUT", "/api/projects/:projectId/custom-key-connections/:name", 404, {
    body: () => ({
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer {token}" },
      fields: { token: { project: "ACME_TOKEN" } },
    }),
  }),
  route(
    "PUT",
    "/api/projects/:projectId/custom-key-connections/:name/cli",
    404,
    {
      body: () => ({
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: "Bearer {token}" },
        fields: { token: { project: "ACME_TOKEN" } },
      }),
    },
  ),
  route("PUT", "/api/projects/:projectId/http-connections/:name", 404, {
    body: () => ({
      baseUrl: "https://api.example.com/v1",
      operations: [
        {
          name: "list_items",
          description: "List items.",
          method: "GET",
          path: "/items",
        },
      ],
      headers: { Authorization: "Bearer {token}" },
      fields: { token: { project: "ACME_TOKEN" } },
    }),
  }),
  route("PUT", "/api/projects/:projectId/http-connections/:name/cli", 404, {
    body: () => ({
      baseUrl: "https://api.example.com/v1",
      operations: [
        {
          name: "list_items",
          description: "List items.",
          method: "GET",
          path: "/items",
        },
      ],
      headers: { Authorization: "Bearer {token}" },
      fields: { token: { project: "ACME_TOKEN" } },
    }),
  }),
  route("POST", "/api/projects/:projectId/http-connections/:name/call", 404, {
    body: () => ({ tool: "list_items", input: {} }),
  }),
  route(
    "POST",
    "/api/projects/:projectId/http-connections/:name/call/cli",
    404,
    { body: () => ({ tool: "list_items", input: {} }) },
  ),
  route("POST", "/api/projects/:projectId/http-connections/:name/connect", 404),
  route(
    "POST",
    "/api/projects/:projectId/http-connections/:name/connect/loopback",
    404,
    { body: () => ({ redirectUri: LOOPBACK_REDIRECT }) },
  ),
  route(
    "POST",
    "/api/projects/:projectId/http-connections/openapi-fetch",
    404,
    {
      body: () => ({ url: "https://api.example.com/openapi.json" }),
    },
  ),
  route(
    "DELETE",
    "/api/projects/:projectId/mcp-connections/:connectionId",
    404,
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/reconnect",
    404,
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/reconnect/loopback",
    404,
    { body: () => ({ redirectUri: LOOPBACK_REDIRECT }) },
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/candidate/confirm",
    404,
    {
      body: () => ({
        candidateId: createUuidV7(),
        fingerprint: "f",
        expectedVersion: 0,
      }),
    },
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/candidate/cancel",
    404,
    { body: () => ({ candidateId: createUuidV7() }) },
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/candidate/confirm/cli",
    404,
    {
      body: () => ({
        candidateId: createUuidV7(),
        fingerprint: "f",
        expectedVersion: 0,
      }),
    },
  ),
  route(
    "POST",
    "/api/projects/:projectId/mcp-connections/:connectionId/candidate/cancel/cli",
    404,
    { body: () => ({ candidateId: createUuidV7() }) },
  ),
  route("POST", "/api/mcp-connection-attempts/:attemptId/complete", null, {
    body: () => ({ completionSecret: "s", state: "s", code: "c" }),
  }),

  // Accounts, usage and platform admin
  route("GET", "/api/username/available", null, {
    query: () => ({ u: "matrix-name" }),
  }),
  route("POST", "/api/username", null, {
    body: () => ({ username: `matrix-${crypto.randomUUID().slice(0, 8)}` }),
  }),
  route("GET", "/api/me/machines", null),
  route("DELETE", "/api/me/machines/:machineId", null),
  route("GET", "/api/orgs/:orgId/usage", 404),
  route("GET", "/api/admin/share-links", 404),
  route("POST", "/api/admin/share-links", 404, {
    body: () => ({ name: "matrix", destinationUrl: "https://example.com" }),
  }),
  route("PATCH", "/api/admin/share-links/:id", 404, {
    body: () => ({ name: "matrix" }),
  }),
  route("POST", "/api/admin/share-links/:id/archive", 404),
];

/** Mounted routes outside the session gate, each with the reason. */
const exempt: Readonly<Record<string, string>> = {
  "GET /api/openapi": "public API docs",
  "GET /api/openapi/json": "public API docs",
  "* /api/auth/*": "better-auth's own routes (sign-in, session, token)",
  "* /api/mcp-relay/:launchConnectionId":
    "authenticated by the managed launch connection token, not a session",
  "GET /api/project-invites/:token":
    "public invite preview; the token is the credential",
  "GET /api/s/:code": "public share-link redirect",
  "GET /api/integrations/github/install":
    "redirect flow: an anonymous caller is sent to /login, not refused",
  "GET /api/integrations/github/callback": "GitHub's OAuth redirect back",
  "POST /api/integrations/github/webhook": "GitHub webhook, HMAC-signed",
  "GET /api/integrations/slack/install":
    "redirect flow: an anonymous caller is sent to /login, not refused",
  "GET /api/integrations/slack/callback": "Slack's OAuth redirect back",
  "POST /api/integrations/slack/events": "Slack events, signature-verified",
  "GET /api/oauth/mcp/client-metadata.json": "public OAuth client metadata",
  "GET /api/oauth/mcp/callback": "MCP OAuth redirect back",
  "POST /api/task-runs/:taskRunId/work-item-reads":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/work-item-creates":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/work-item-upserts":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/work-item-source-cursor":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/store-get":
    "the run's claim token is the credential; the code step holds no session",
  "POST /api/task-runs/:taskRunId/store-list":
    "the run's claim token is the credential; the code step holds no session",
  "POST /api/task-runs/:taskRunId/store-apply":
    "the run's claim token is the credential; the code step holds no session",
  "POST /api/task-runs/:taskRunId/files-list":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-stat":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-download-url":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-uploads":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-uploads/:uploadId/record":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-moves":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-deletes":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/files-run-output-download-url":
    "the run's claim token is the credential; the step holds no session",
  "POST /api/task-runs/:taskRunId/pipeline-drafts":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/git-credentials":
    "the run's claim token is the credential; the git credential helper holds no session",
  "POST /api/task-runs/:taskRunId/task-reads":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/task-runs/:taskRunId/task-log-reads":
    "the run's claim token is the credential; the agent holds no session",
  "POST /api/internal/automations/schedules/tick": "service bearer token",
  "POST /api/internal/connections/sweep": "service bearer token",
  "POST /api/internal/demo-project/refresh": "service bearer token",
  "POST /api/internal/executions/prune-scheduled-tasks": "service bearer token",
  "POST /api/internal/executions/purge-abandoned-logs": "service bearer token",
  "POST /api/internal/executions/sweep-deleted-storage": "service bearer token",
  "POST /api/internal/integrations/reconcile": "service bearer token",
  "POST /api/internal/integrations/slack/events/sweep": "service bearer token",
  "POST /api/internal/outbox/dispatch": "service bearer token",
  "POST /api/internal/usage/reconcile-storage": "service bearer token",
};

const keyOf = (entry: { method: string; path: string }) =>
  `${entry.method} ${entry.path}`;

const app = createApp(
  createAppContext({
    logFeedConnection: {
      url: "https://feed.example.com",
      tokenSecret: "matrix-log-feed-secret",
    },
    workSignalConnection: {
      url: "https://signal.example.com",
      tokenSecret: "matrix-work-signal-secret",
    },
    slackAppConfig: () => ({
      clientId: "matrix-client-id",
      clientSecret: "matrix-client-secret",
      signingSecret: "matrix-signing-secret",
    }),
  }),
);
const apiClient = createScarnTreaty(app);

const PATH_PARAM_PATTERN = /:(\w+)/gu;

/** Sent on every request so `requireTrustedOrigin` never stands in for auth. */
const TRUSTED_ORIGIN = getBetterAuthTrustedOrigins()[0] ?? "";

const send = async (
  entry: MatrixEntry,
  fixture: Fixture,
  headers: Record<string, string>,
): Promise<number> => {
  const path = entry.path.replace(
    PATH_PARAM_PATTERN,
    (_match, name: string) => fixture.params[name] ?? createUuidV7(),
  );
  const url = new URL(`http://localhost${path}`);
  for (const [name, value] of Object.entries(entry.query?.(fixture) ?? {})) {
    url.searchParams.set(name, value);
  }
  const body = entry.body?.(fixture);
  const requestHeaders: Record<string, string> = {
    ...headers,
    origin: TRUSTED_ORIGIN,
  };
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  const response = await app.handle(
    new Request(url, {
      method: entry.method,
      headers: requestHeaders,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return response.status;
};

const createFixture = async (): Promise<Fixture> => {
  const [owner, outsider] = await Promise.all([
    createProjectSecretsTestUser("matrix-owner"),
    createProjectSecretsTestUser("matrix-outsider"),
  ]);
  const headers = { ...owner.authHeaders };
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: `Route Auth Matrix ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/route-auth-matrix.git",
      },
      { headers },
    ),
  );
  const projectId = parseUuidV7(project.id);
  const stepDefinition = await unwrapAsync(
    apiClient.api["step-definitions"].post(
      buildAgentStepDefinitionPayload(projectId),
      { headers },
    ),
  );
  const stepDefinitionId = parseUuidV7(stepDefinition.id);
  const { taskRunId, claimToken } = await claimStep(
    apiClient,
    headers,
    projectId,
    stepDefinitionId,
    "matrix-worker",
  );
  const [workItemId, otherWorkItemId, definition, conversation] =
    await Promise.all([
      seedWorkItem(projectId),
      seedWorkItem(projectId),
      createPipelineFromDocument(
        apiClient,
        headers,
        projectId,
        singleStepPipelineDocument(
          `matrix-${crypto.randomUUID()}`,
          stepDefinition.key,
        ),
      ),
      unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .conversations.post({ body: "Route auth matrix" }, { headers }),
      ),
    ]);
  const execution = await unwrapAsync(
    apiClient.api["pipeline-executions"].post(
      {
        projectId,
        workItemId,
        pipelineDefinitionId: parseUuidV7(definition.id),
      },
      { headers },
    ),
  );
  const taskRun = await unwrapAsync(
    apiClient.api["task-runs"]({ taskRunId }).get({ headers }),
  );
  const taskId: UuidV7 = parseUuidV7(taskRun.taskId);
  return {
    owner,
    outsider,
    project,
    claimToken,
    params: {
      projectId,
      workItemId,
      otherWorkItemId,
      stepDefinitionId,
      pipelineDefinitionId: definition.id,
      version: "1",
      number: "1",
      pipelineExecutionId: execution.id,
      visitId: execution.visits[0]?.id ?? createUuidV7(),
      taskId,
      id: taskId,
      type: "task",
      taskRunId,
      conversationId: conversation.id,
      userId: owner.userId,
      key: "matrix",
      namespace: "matrix",
      ruleKey: "matrix",
      name: "matrix",
      token: `matrix-${crypto.randomUUID()}`,
      installationId: "1",
    },
  };
};

describe("route auth matrix", () => {
  let fixture: Fixture;

  beforeAll(async () => {
    fixture = await createFixture();
  });

  test("every mounted route is in the matrix or exempt", () => {
    const listed = new Set([...matrix.map(keyOf), ...Object.keys(exempt)]);
    const mounted = new Set(
      app.routes
        .filter((mountedRoute) => mountedRoute.method !== "HEAD")
        .map(keyOf),
    );
    const unlisted = [...mounted].filter((key) => !listed.has(key)).sort();
    const stale = [...listed].filter((key) => !mounted.has(key)).sort();

    expect(
      unlisted,
      "Add these routes to route-auth.matrix.test.ts (matrix or exempt)",
    ).toEqual([]);
    expect(stale, "These listed routes are no longer mounted").toEqual([]);
    expect(matrix.length).toBe(new Set(matrix.map(keyOf)).size);
  });

  concurrentTest.each(matrix.map((entry) => [keyOf(entry), entry] as const))(
    "%s refuses a caller without a session or outside the project",
    async (_name, entry) => {
      const [anonymous, outsider] = await Promise.all([
        send(entry, fixture, {}),
        entry.outsider === null
          ? Promise.resolve(null)
          : send(entry, fixture, fixture.outsider.authHeaders),
      ]);
      expect({ anonymous, outsider }).toEqual({
        anonymous: entry.anonymous ?? 401,
        outsider: entry.outsider,
      });
    },
  );
});
