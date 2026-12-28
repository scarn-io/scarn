import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import type { Condition } from "@scarn/sdk/contracts/pipeline-document";
import type { AutomationRepo } from "./automation-repo";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import {
  githubInstallationSettingsUrl,
  missingGitHubEventGrants,
  type GitHubGrantEventInput,
} from "@scarn/core/integrations/github-installation/domain/github-installation-grants";

export type AutomationIntegrationKind = "github_app" | "slack";

export const integrationKindOfEvent = (
  event: string,
): AutomationIntegrationKind | null =>
  event.startsWith("integrations.github.")
    ? "github_app"
    : event.startsWith("integrations.slack.")
      ? "slack"
      : null;

export type IntegrationRuleCheckDeps = {
  projectIntegrationRepo: Pick<ProjectIntegrationRepo, "listByProjectId">;
  githubInstallationRepo: Pick<GitHubInstallationRepo, "findByInstallationId">;
};

export type IntegrationRuleStatus = {
  event: string;
  kind: AutomationIntegrationKind;
  ready: boolean;
  warnings: string[];
  missingIntegration: boolean;
  unknown: boolean;
  missingEvents: string[];
  missingPermissions: string[];
  installationSettingsUrls: string[];
};

/** Live connection/grant status; never treats a personal token as a webhook source. */
export const integrationRuleStatuses = async (
  projectId: UuidV7,
  document: AutomationDocument,
  deps: IntegrationRuleCheckDeps,
  tx?: DbExecutor,
): Promise<IntegrationRuleStatus[]> => {
  const events = [...new Set(document.rules.map((rule) => rule.event))].flatMap(
    (event) => {
      const kind = integrationKindOfEvent(event);
      return kind ? [{ event, kind }] : [];
    },
  );
  if (events.length === 0) return [];
  const integrations = await deps.projectIntegrationRepo.listByProjectId(
    projectId,
    tx,
  );
  const installations = await Promise.all(
    integrations.flatMap((integration) =>
      integration.kind === "github_app" &&
      events.some(({ kind }) => kind === "github_app")
        ? [
            deps.githubInstallationRepo.findByInstallationId(
              integration.installationId,
              tx,
            ),
          ]
        : [],
    ),
  );
  return events.map(({ event, kind }) => {
    const connected = integrations.some(
      (integration) => integration.kind === kind,
    );
    let warnings: string[] = [];
    let unknown = false;
    let missingEvents: string[] = [];
    let missingPermissions: string[] = [];
    if (!connected) {
      warnings = [
        `AUTOMATION_INTEGRATION_MISSING: ${event} is waiting for a ${kind} project integration. Connect ${kind} to receive this event.`,
      ];
    } else if (kind === "github_app") {
      const missing = installations.map((installation) =>
        missingGitHubEventGrants(
          installation?.grants ?? null,
          event as GitHubGrantEventInput,
        ),
      );
      if (
        !missing.some(
          (grant) =>
            !grant.unknown &&
            grant.events.length === 0 &&
            grant.permissions.length === 0,
        )
      ) {
        unknown = missing.some((grant) => grant.unknown);
        const events = [...new Set(missing.flatMap((grant) => grant.events))];
        const permissions = [
          ...new Set(missing.flatMap((grant) => grant.permissions)),
        ];
        missingEvents = events;
        missingPermissions = permissions;
        warnings = [
          `AUTOMATION_EVENT_NOT_GRANTED: ${event} is waiting for GitHub App grants${unknown ? " (installation grants are unknown)" : ""}. Review and approve the installation's event subscriptions (${events.join(", ") || "already granted"}) and permissions (${permissions.join(", ") || "already granted"}), then refresh the installation.`,
        ];
      }
    }
    return {
      event,
      kind,
      ready: warnings.length === 0,
      warnings,
      missingIntegration: !connected,
      unknown,
      missingEvents,
      missingPermissions,
      installationSettingsUrls:
        kind === "github_app"
          ? integrations.flatMap((integration) =>
              integration.kind === "github_app"
                ? [
                    githubInstallationSettingsUrl(
                      integration.installationId,
                      installations.find(
                        (item) =>
                          item?.installationId === integration.installationId,
                      ) ?? null,
                    ),
                  ]
                : [],
            )
          : [],
    };
  });
};

export const integrationRuleWarnings = async (
  projectId: UuidV7,
  document: AutomationDocument,
  deps: IntegrationRuleCheckDeps,
  tx?: DbExecutor,
): Promise<string[]> =>
  (await integrationRuleStatuses(projectId, document, deps, tx))
    .filter((status) => status.kind === "github_app")
    .flatMap((status) => status.warnings);

/** Latest project automations declaring rules for an integration, in key order. */
export const listIntegrationRuleAutomations = async (
  projectId: UuidV7,
  kind: AutomationIntegrationKind,
  automationRepo: Pick<AutomationRepo, "listByProjectId">,
  tx?: DbExecutor,
): Promise<IntegrationRuleAutomation[]> =>
  (await automationRepo.listByProjectId(projectId, tx))
    .filter(
      ({ automation, latestVersion }) =>
        automation.scope === "project" &&
        latestVersion?.document.rules.some(
          (rule) => integrationKindOfEvent(rule.event) === kind,
        ),
    )
    .map(({ automation }) => ({
      id: automation.id,
      key: automation.key,
      title: automation.title,
      enabled: automation.enabled,
    }));

/** Automations waiting for a connection or installation approval, enabled or not. */
export const listWaitingIntegrationAutomations = async (
  projectId: UuidV7,
  kind: AutomationIntegrationKind,
  deps: IntegrationRuleCheckDeps & {
    automationRepo: Pick<AutomationRepo, "listByProjectId">;
  },
  tx?: DbExecutor,
) => {
  const automations = await deps.automationRepo.listByProjectId(projectId, tx);
  const checked = await Promise.all(
    automations.flatMap(({ automation, latestVersion }) =>
      automation.scope === "project" && latestVersion
        ? [
            (async () => ({
              id: automation.id,
              key: automation.key,
              title: automation.title,
              enabled: automation.enabled,
              statuses: (
                await integrationRuleStatuses(
                  projectId,
                  latestVersion.document,
                  deps,
                  tx,
                )
              ).filter((status) => status.kind === kind && !status.ready),
            }))(),
          ]
        : [],
    ),
  );
  return checked.filter((automation) => automation.statuses.length > 0);
};

/** A project automation whose latest version declares integration rules. */
export type IntegrationRuleAutomation = {
  id: UuidV7;
  key: string;
  title: string | null;
  enabled: boolean;
};

export type SlackMentionAutomation = IntegrationRuleAutomation;

/**
 * The project's automations that handle Slack mentions (decision 18): those
 * with project scope whose latest version has a `slack.mention` rule,
 * enabled or not, in key order (the order a mention tries them).
 */
export const listSlackMentionAutomations = async (
  projectId: UuidV7,
  automationRepo: Pick<AutomationRepo, "listByProjectId">,
  tx?: DbExecutor,
): Promise<SlackMentionAutomation[]> =>
  listIntegrationRuleAutomations(projectId, "slack", automationRepo, tx);

const SLACK_CHANNEL_REF = "event.slack.channelId";

const conditionReadsSlackChannel = (condition: Condition): boolean =>
  condition.path === SLACK_CHANNEL_REF ||
  condition.ref === SLACK_CHANNEL_REF ||
  (condition.all?.some(conditionReadsSlackChannel) ?? false) ||
  (condition.any?.some(conditionReadsSlackChannel) ?? false) ||
  (condition.not !== undefined && conditionReadsSlackChannel(condition.not));

/**
 * A mention rule answers in every channel the bot is in unless its `when`
 * filters by channel (decision 11). One warning per route, and for
 * `otherwise`, whose conditions never read `event.slack.channelId`; a
 * `skip` starts nothing, so it needs no filter.
 */
export const slackMentionChannelFilterWarnings = (
  document: AutomationDocument,
): string[] =>
  document.rules.flatMap((rule) =>
    rule.event !== "integrations.slack.mention"
      ? []
      : [
          ...rule.next.routes.flatMap((route, index) =>
            route.kind === "skip" ||
            (route.when !== undefined && conditionReadsSlackChannel(route.when))
              ? []
              : [`route ${String(index)}`],
          ),
          ...(rule.next.otherwise && rule.next.otherwise.kind !== "skip"
            ? ["otherwise"]
            : []),
        ].map(
          (target) =>
            `AUTOMATION_SLACK_RULE_NO_CHANNEL_FILTER: slack.mention rule '${rule.key}' ${target} doesn't check event.slack.channelId, so it answers in every channel the bot is in. Filter with equal(r.event.slack.channelId, "C…") in \`when\`.`,
        ),
  );
