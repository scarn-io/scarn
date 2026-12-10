import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/** What a bot token ciphertext is bound to. */
export type SlackBotTokenTarget = {
  installationId: UuidV7;
  credentialVersion: number;
};

const lengthPrefixed = (tag: string, parts: readonly string[]): string =>
  [tag, ...parts.map((part) => `${String(part.length)}:${part}`)].join("|");

/**
 * The additional authenticated data a Slack installation's bot token is
 * encrypted with (decision 5 of `docs/plans/slack-integration.md`). A
 * ciphertext copied onto another installation, or left over from before a
 * reinstall bumped `credentialVersion`, fails to decrypt.
 */
export const slackBotTokenAad = (target: SlackBotTokenTarget): string =>
  lengthPrefixed("slack-bot-token:v1", [
    target.installationId,
    String(target.credentialVersion),
  ]);
