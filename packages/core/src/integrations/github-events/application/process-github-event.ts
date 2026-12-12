import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { CoreError, CoreValidationError } from "@scarn/core/lib/errors";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { AutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-event-rule-repo";
import {
  fireRule,
  type FireRuleDeps,
} from "@scarn/core/pipeline-definitions/automation/application/fire-rule";
import {
  selectTargets,
  type GitHubEventContext,
} from "@scarn/core/pipeline-definitions/automation/application/automation-event-context";
import type { IntegrationEventRule } from "@scarn/sdk/contracts/automation-document";
import { z, ZodError } from "zod";
import type { InboundEventRepo } from "../../inbound-events/application/inbound-event-repo";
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

export type ProcessGitHubEventDeps = {
  inboundEventRepo: InboundEventRepo;
  githubInstallationRepo: GitHubInstallationRepo;
  projectIntegrationRepo: ProjectIntegrationRepo;
  issueSync: UpsertWorkItemFromGitHubIssueWebhookDeps;
  automation: {
    automationRepo: AutomationRepo;
    automationEventRuleRepo: AutomationEventRuleRepo;
    fireRule: FireRuleDeps;
  };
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

// eslint-disable-next-line local/no-unknown-parameter-type -- exceptions are untrusted runtime values, not provider input
const classifyDispatchFailure = (error: unknown): string => {
  if (error instanceof CoreError) return error.code;
  if (error instanceof ZodError) return "invalid_rule";
  if (
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof SyntaxError ||
    error instanceof ReferenceError
  )
    return error.name;
  const cause = error instanceof Error && error.cause ? error.cause : error;
  if (
    typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string" &&
    /^(22|23|42)[A-Z0-9]{3}$/.test(cause.code)
  )
    return `database_${cause.code}`;
  return "retryable_dispatch";
};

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
        reason: "retryable_dispatch",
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
        ] as const;
        const githubEvent = githubEvents.find((name) => name === event.event);
        const dispatches = [];
        const enumeratedProjects = new Set<UuidV7>();
        if (githubEvent) {
          const automationDeps = deps.automation;
          for (const integration of integrations) {
            try {
              const matchedRepo = integration.scope.repos.find(
                (candidate) => candidate.id === repo.id,
              );
              if (!matchedRepo) continue;
              const automations =
                await automationDeps.automationRepo.listEnabledProjectAutomations(
                  integration.projectId,
                );
              for (const { automation } of automations) {
                const liveRules =
                  await automationDeps.automationEventRuleRepo.listLiveByAutomationId(
                    automation.id,
                  );
                for (const liveRule of liveRules) {
                  if (liveRule.event !== `integrations.github.${githubEvent}`)
                    continue;
                  dispatches.push(
                    await context.dispatch(
                      {
                        projectId: integration.projectId,
                        automationId: automation.id,
                        ruleKey: liveRule.key,
                      },
                      async (tx) => {
                        const current =
                          await automationDeps.automationRepo.lockByKey(
                            integration.projectId,
                            automation.key,
                            tx,
                          );
                        const version = current?.enabled
                          ? await automationDeps.automationRepo.loadLatestActiveVersion(
                              automation.id,
                              tx,
                            )
                          : null;
                        const live =
                          await automationDeps.automationEventRuleRepo.listLiveByAutomationId(
                            automation.id,
                            tx,
                          );
                        const rule = version?.document.rules.find(
                          (candidate): candidate is IntegrationEventRule =>
                            candidate.key === liveRule.key &&
                            candidate.event === liveRule.event,
                        );
                        const ownerRule = live.find(
                          (candidate) => candidate.id === liveRule.id,
                        );
                        if (
                          !current?.enabled ||
                          !version ||
                          !rule ||
                          !ownerRule
                        ) {
                          return {
                            outcome: "skipped",
                            reason: "rule_removed",
                            taskId: null,
                            pipelineRunId: null,
                          };
                        }
                        const ruleContext: GitHubEventContext = {
                          event: `integrations.github.${githubEvent}`,
                          github: {
                            event: githubEvent,
                            action: event.action,
                            deliveryId: event.deliveryId,
                            repo: {
                              id: matchedRepo.id,
                              fullName: matchedRepo.fullName,
                            },
                          },
                          payload:
                            event.payload as GitHubEventContext["payload"],
                        };
                        const result = await fireRule(
                          {
                            projectId: integration.projectId,
                            automationId: automation.id,
                            eventRule: {
                              eventRuleId: ownerRule.id,
                              concurrency: ownerRule.concurrency,
                              concurrencyGroupKeys:
                                ownerRule.concurrencyGroupKeys,
                            },
                            ...(rule.conversation === undefined
                              ? {}
                              : { conversation: rule.conversation }),
                          },
                          selectTargets(rule, ruleContext)[0] ?? null,
                          ruleContext,
                          automationDeps.fireRule,
                          tx,
                        );
                        if (result.outcome === "failed") throw result.error;
                        return {
                          outcome: result.outcome,
                          reason: result.reason,
                          taskId: result.taskId,
                          pipelineRunId: result.pipelineRunId,
                          ...("turnId" in result && result.turnId
                            ? { turnId: result.turnId }
                            : {}),
                        };
                      },
                    ),
                  );
                }
              }
              enumeratedProjects.add(integration.projectId);
            } catch (error) {
              failures.push(error);
            }
          }
        }
        const recorded = await deps.inboundEventRepo.listDispatches(
          id,
          context.tx,
        );
        for (const prior of recorded) {
          if (
            prior.outcome === "failed" &&
            prior.reason === "retryable_dispatch" &&
            enumeratedProjects.has(prior.projectId) &&
            !dispatches.some(
              (dispatch) =>
                dispatch.projectId === prior.projectId &&
                dispatch.automationId === prior.automationId &&
                dispatch.ruleKey === prior.ruleKey,
            )
          ) {
            await context.dispatch(
              {
                projectId: prior.projectId,
                automationId: prior.automationId,
                ruleKey: prior.ruleKey,
              },
              () =>
                Promise.resolve({
                  outcome: "skipped",
                  reason: "rule_removed",
                  taskId: null,
                  pipelineRunId: null,
                }),
            );
          }
        }
        const completed = await deps.inboundEventRepo.listDispatches(
          id,
          context.tx,
        );
        if (completed.length > 0) {
          return completed.every(
            (dispatch) =>
              dispatch.outcome === "failed" &&
              dispatch.reason === "retryable_dispatch",
          )
            ? { status: "failed", reason: "retryable_dispatch" }
            : { status: "processed", reason: null };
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
