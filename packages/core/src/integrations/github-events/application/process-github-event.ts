import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { GitHubEventContext } from "@scarn/core/pipeline-definitions/automation/application/automation-event-context";
import { z, ZodError } from "zod";
import {
  classifyDispatchFailure,
  completionOfDispatches,
  dispatchIntegrationRules,
  RETRYABLE_DISPATCH,
  type DispatchIntegrationRulesDeps,
} from "../../inbound-events/application/dispatch-integration-rules";
import { processInboundEvent } from "../../inbound-events/application/process-inbound-event";
import { readStoredGitHubEventPayload } from "../contracts/github-event-payload-stored";
import type { GitHubInstallationRepo } from "../../github-installation/application/github-installation-repo";
import type { ProjectIntegrationRepo } from "../../project-integration/application/project-integration-repo";
import { recordGitHubInstallationGrants } from "../../github-installation/application/record-github-installation-grants";
import { handleInstallationDeleted } from "../../github-installation/application/handle-installation-deleted";
import { handleInstallationRepositoriesRemoved } from "../../github-installation/application/handle-installation-repositories-removed";
import { resolveProjectIntegrationsForRepo } from "../../github-installation/application/resolve-project-integration-for-repo";
import {
  upsertWorkItemFromGitHubIssueWebhook,
  type UpsertWorkItemFromGitHubIssueWebhookDeps,
} from "../../github-ingest/application/upsert-work-item-from-github-issue-webhook";
import type { GitHubIssue } from "../../github-ingest/infra/github-issues-client";

export type ProcessGitHubEventDeps = DispatchIntegrationRulesDeps & {
  githubInstallationRepo: GitHubInstallationRepo;
  projectIntegrationRepo: ProjectIntegrationRepo;
  issueSync: UpsertWorkItemFromGitHubIssueWebhookDeps;
  transaction: <T>(run: (tx: DbTransaction) => Promise<T>) => Promise<T>;
  timeProvider: TimeProvider;
};

const issueSyncActions = new Set([
  "opened",
  "edited",
  "closed",
  "reopened",
  "labeled",
  "unlabeled",
  "assigned",
  "unassigned",
]);

const issueSchema: z.ZodType<GitHubIssue> = z.object({
  id: z.number(),
  node_id: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  html_url: z.string(),
  state: z.enum(["open", "closed"]),
  state_reason: z.string().nullish(),
  user: z.object({ login: z.string().optional() }).nullish(),
  labels: z
    .array(z.union([z.string(), z.object({ name: z.string().optional() })]))
    .optional(),
  assignees: z.array(z.object({ login: z.string().optional() })).optional(),
  comments: z.number().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  closed_at: z.string().nullish(),
  pull_request: z.unknown().optional(),
});

/**
 * Lifecycle and issue synchronization precede raw-rule dispatch. Every rule's
 * effects and decision commit independently, without holding project locks in
 * the delivery claim transaction.
 */
export const processGitHubEvent = (
  id: UuidV7,
  deps: ProcessGitHubEventDeps,
): Promise<"processed" | "failed" | "skipped"> =>
  processInboundEvent(id, {
    ...deps,
    adapter: {
      source: "github",
      retryDispatch: {
        reason: RETRYABLE_DISPATCH,
        classify: classifyDispatchFailure,
      },
      read: (row) => {
        const read = readStoredGitHubEventPayload(row.schemaVersion, row);
        return read.success
          ? { ...read, value: { ...read.value, deliveryId: row.externalId } }
          : read;
      },
      async process(event, context) {
        const { installationId, payload, repo } = event;
        if (event.event === "installation") {
          if (
            event.action === "created" ||
            event.action === "new_permissions_accepted"
          ) {
            await recordGitHubInstallationGrants(
              { installation: payload["installation"] },
              deps.githubInstallationRepo,
            );
          } else if (event.action === "deleted" && installationId) {
            await handleInstallationDeleted(installationId, deps);
          }
        } else if (
          event.event === "installation_repositories" &&
          event.action === "removed" &&
          installationId
        ) {
          const removed = z
            .array(z.object({ id: z.number().optional() }))
            .safeParse(payload["repositories_removed"]);
          const removedRepositoryIds = removed.success
            ? removed.data.flatMap((repo) =>
                repo.id === undefined ? [] : [repo.id],
              )
            : [];
          if (removedRepositoryIds.length > 0) {
            await handleInstallationRepositoriesRemoved(
              { installationId, removedRepositoryIds },
              deps,
            );
          }
        }

        if (!installationId || !repo) {
          return { status: "processed", reason: null };
        }
        const integrations = await resolveProjectIntegrationsForRepo(
          { installationId, repositoryId: repo.id },
          deps,
        );
        if (integrations.length === 0) {
          return { status: "processed", reason: "no_matching_project" };
        }
        const failures: unknown[] = [];
        let invalidIssue = false;
        if (
          event.event === "issues" &&
          issueSyncActions.has(event.action ?? "") &&
          payload["issue"]
        ) {
          const issue = issueSchema.safeParse(payload["issue"]);
          if (!issue.success) {
            invalidIssue = true;
          }
          for (const integration of issue.success ? integrations : []) {
            if (!issue.success) continue;
            try {
              await deps.transaction(async (tx) => {
                await upsertWorkItemFromGitHubIssueWebhook(
                  {
                    projectId: integration.projectId,
                    repoFullName:
                      integration.scope.repos.find(
                        (repo) => repo.id === event.repo?.id,
                      )?.fullName ??
                      event.repo?.fullName ??
                      "",
                    issue: issue.data,
                  },
                  { ...deps.issueSync, dbExecutor: tx },
                );
              });
            } catch (error) {
              if (
                error instanceof ZodError ||
                error instanceof CoreValidationError
              ) {
                invalidIssue = true;
              } else {
                failures.push(error);
              }
            }
          }
        }
        const githubEvents = [
          "issues",
          "issue_comment",
          "pull_request",
          "workflow_run",
          "check_suite",
          "check_run",
        ] as const;
        const githubEvent = githubEvents.find((name) => name === event.event);
        const projects = githubEvent
          ? integrations.flatMap((integration) => {
              const matchedRepo = integration.scope.repos.find(
                (candidate) => candidate.id === repo.id,
              );
              if (!matchedRepo) return [];
              const ruleContext: GitHubEventContext = {
                event: `integrations.github.${githubEvent}`,
                github: {
                  event: githubEvent,
                  action: event.action,
                  deliveryId: event.deliveryId,
                  repo: { id: matchedRepo.id, fullName: matchedRepo.fullName },
                },
                payload: event.payload as GitHubEventContext["payload"],
              };
              return [
                { projectId: integration.projectId, context: ruleContext },
              ];
            })
          : [];
        const dispatched = await dispatchIntegrationRules(
          id,
          projects,
          deps,
          context,
        );
        failures.push(...dispatched.failures);
        if (dispatched.completed.length > 0) {
          return completionOfDispatches(dispatched.completed);
        }
        if (failures.length > 0) {
          throw new AggregateError(
            failures,
            "GitHub project processing failed",
          );
        }
        return invalidIssue
          ? { status: "failed", reason: "invalid_issue" }
          : { status: "processed", reason: null };
      },
    },
  });
