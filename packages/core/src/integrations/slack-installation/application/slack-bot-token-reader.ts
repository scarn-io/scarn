import type { EncryptedSecretValue } from "@scarn/core/secrets/secret/domain/encrypted-secret-value";
import type { SlackBotTokenTarget } from "../domain/slack-bot-token-aad";
import type { SlackInstallationEntity } from "../domain/slack-installation-entity";

/**
 * The only port that decrypts a Slack bot token (decision 5 of
 * `docs/plans/slack-integration.md`). Server-side only: the token goes to
 * the Slack Web API client and nowhere else — no route, DTO, log, worker or
 * agent. Throws when the installation is revoked or the ciphertext doesn't
 * match its id and credential version.
 */
export type SlackBotTokenReader = {
  read(installation: SlackInstallationEntity): string;
};

/** Encrypts a new bot token for an installation id and credential version. */
export type SlackBotTokenSealer = {
  seal(token: string, target: SlackBotTokenTarget): EncryptedSecretValue;
};
