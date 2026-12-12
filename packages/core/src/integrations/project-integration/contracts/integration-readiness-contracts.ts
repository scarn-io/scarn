import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

export const integrationRuleStatusSchema = z.object({
  event: z.string(),
  kind: z.enum(["github_app", "slack"]),
  ready: z.boolean(),
  warnings: z.array(z.string()),
  missingIntegration: z.boolean(),
  unknown: z.boolean(),
  missingEvents: z.array(z.string()),
  missingPermissions: z.array(z.string()),
  installationSettingsUrls: z.array(z.url()),
});

const automationReadinessSchema = z.object({
  id: uuidV7Schema,
  key: z.string(),
  title: z.string().nullable(),
  enabled: z.boolean(),
  statuses: z.array(integrationRuleStatusSchema),
});

export const projectIntegrationReadinessSchema = z.object({
  automations: z.array(automationReadinessSchema),
  integrations: z.array(
    z.object({
      kind: z.enum(["github_app", "slack"]),
      waitingAutomations: z.array(automationReadinessSchema),
    }),
  ),
});
