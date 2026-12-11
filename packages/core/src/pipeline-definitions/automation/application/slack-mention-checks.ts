import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import type { JsonSchema } from "@scarn/sdk/contracts/pipeline-document";
import type { ValidationError } from "@scarn/shared-core/pipelines";
import { formatValidationError } from "@scarn/shared-core/pipelines";
import type { AutomationRepo } from "./automation-repo";

const hasSlackMentionRule = (document: AutomationDocument | undefined) =>
  document?.rules.some((rule) => rule.event === "slack.mention") ?? false;

/** A project automation whose latest version has a `slack.mention` rule. */
export type SlackMentionAutomation = {
  id: UuidV7;
  key: string;
  title: string | null;
  enabled: boolean;
};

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
  (await automationRepo.listByProjectId(projectId, tx))
    .filter(
      ({ automation, latestVersion }) =>
        automation.scope === "project" &&
        hasSlackMentionRule(latestVersion?.document),
    )
    .map(({ automation }) => ({
      id: automation.id,
      key: automation.key,
      title: automation.title,
      enabled: automation.enabled,
    }));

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
    rule.event !== "slack.mention"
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
