import { randomBytes } from "node:crypto";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import {
  SlackInstallationEntity,
  type SealSlackBotToken,
} from "@/integrations/slack-installation/domain/slack-installation-entity";
import { DrizzleSlackInstallationRepo } from "@/integrations/slack-installation/infra/drizzle-slack-installation-repo";

/**
 * Saves an active Slack installation for `teamId`. Without `seal` the
 * ciphertext is a placeholder (no real token; reading it fails), for tests
 * that only need `project_integrations.slack_installation_id` to point at a
 * row; pass the app context's `slackBotTokens.seal` to store a readable one.
 */
export const seedSlackInstallation = async (
  teamId: string = `T${crypto.randomUUID()}`,
  seal?: SealSlackBotToken,
): Promise<UuidV7> => {
  const installation = await new DrizzleSlackInstallationRepo().create(
    SlackInstallationEntity.install({
      grant: {
        teamId,
        teamName: "Test Workspace",
        botUserId: "U0SCARN",
        appId: "A0SCARN",
        scopes: ["app_mentions:read"],
      },
      seal:
        seal ??
        (() => ({
          ciphertext: randomBytes(16),
          iv: randomBytes(12),
          authTag: randomBytes(16),
          keyVersion: 1,
        })),
      installedByUserId: null,
    }),
  );
  return installation.id;
};
