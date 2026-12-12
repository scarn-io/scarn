import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import type { ValidationError } from "@scarn/shared-core/pipelines";
import { formatValidationError } from "@scarn/shared-core/pipelines";
import type { AutomationRepo } from "./automation-repo";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import {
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
                    (() => {
                      const installation = installations.find(
                        (item) =>
                          item?.installationId === integration.installationId,
                      );
                      const accountPath =
                        installation?.accountType === "Organization" &&
                        installation.accountLogin
                          ? `organizations/${encodeURIComponent(installation.accountLogin)}/settings`
                          : "settings";
                      return `https://github.com/${accountPath}/installations/${encodeURIComponent(integration.installationId)}`;
                    })(),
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

const hasSlackMentionRule = (document: AutomationDocument | undefined) =>
  document?.rules.some((rule) => rule.event === "integrations.slack.mention") ??
  false;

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

const declaresStringReply = (outputSchema: JsonSchema | undefined) => {
  if (typeof outputSchema !== "object") {
    return false;
  }
  const reply = outputSchema.properties?.["reply"];
  if (typeof reply !== "object") {
    return false;
  }
  return Array.isArray(reply.type)
    ? reply.type.includes("string")
    : reply.type === "string";
};

/**
 * A `slack.mention` run posts its pipeline's `output.reply` back to the
 * thread (decision 2), so every pipeline a `slack.mention` rule targets must
 * declare an `outputSchema` with a string `reply`.
 */
export const slackTargetNoReplyError = (
  document: AutomationDocument,
  pipelineVersions: ReadonlyMap<string, PipelineGraphVersionEntity>,
): CoreValidationError | null => {
  const errors: ValidationError[] = document.rules.flatMap((rule, ruleIndex) =>
    rule.event !== "integrations.slack.mention"
      ? []
      : [
          ...rule.next.routes.map((target, index) => ({
            target,
            path: `routes/${String(index)}`,
          })),
          ...(rule.next.otherwise
            ? [{ target: rule.next.otherwise, path: "otherwise" }]
            : []),
        ].flatMap(({ target, path }) => {
          if (target.kind !== "pipeline") {
            return [];
          }
          const version = pipelineVersions.get(target.to);
          if (
            !version ||
            declaresStringReply(version.definitionJson.outputSchema)
          ) {
            return [];
          }
          return [
            {
              code: "schema" as const,
              path: `/rules/${String(ruleIndex)}/next/${path}/to`,
              message: `slack.mention rule '${rule.key}' starts pipeline '${target.to}', which has no string \`reply\` in its output`,
              hint: "Declare `output: { reply: string }` on the pipeline; its reply is posted to the Slack thread",
            },
          ];
        }),
  );
  return errors.length === 0
    ? null
    : new CoreValidationError(
        `Automation document is invalid:\n${errors.map(formatValidationError).join("\n")}`,
        "AUTOMATION_SLACK_TARGET_NO_REPLY",
        { errors },
      );
};

/**
 * Several enabled automations may handle `slack.mention` (decision 20): the
 * first matching rule wins. When `document` has a `slack.mention` rule, one
 * warning per other enabled automation in the project whose latest version
 * has one too.
 */
export const slackMentionOverlapWarnings = async (
  projectId: UuidV7,
  key: string,
  document: AutomationDocument | undefined,
  automationRepo: AutomationRepo,
  tx: DbExecutor,
): Promise<string[]> => {
  if (!hasSlackMentionRule(document)) {
    return [];
  }
  const enabled = await automationRepo.listEnabledProjectAutomations(
    projectId,
    tx,
  );
  return enabled
    .filter(
      ({ automation, latestVersion }) =>
        automation.key !== key && hasSlackMentionRule(latestVersion?.document),
    )
    .map(
      ({ automation }) =>
        `Automation "${automation.key}" also handles slack.mention; the first matching rule (by automation key, then rule order) starts a run.`,
    );
};
