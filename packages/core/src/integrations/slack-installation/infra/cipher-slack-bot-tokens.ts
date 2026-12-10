import { CoreError } from "@scarn/core/lib/errors";
import type {
  EncryptedSecretValue,
  SecretCipher,
} from "@scarn/core/secrets/secret/application/secret-cipher";
import type {
  SlackBotTokenReader,
  SlackBotTokenSealer,
} from "../application/slack-bot-token-reader";
import {
  slackBotTokenAad,
  type SlackBotTokenTarget,
} from "../domain/slack-bot-token-aad";
import type { SlackInstallationEntity } from "../domain/slack-installation-entity";

const slackInstallationRevoked = () =>
  new CoreError({
    code: "SLACK_INSTALLATION_REVOKED",
    message: "Scarn was removed from the Slack workspace; add it again.",
    status: 409,
  });

/** Seals and reads Slack bot tokens with `SecretCipher`, AAD-bound per `slackBotTokenAad`. */
export class CipherSlackBotTokens
  implements SlackBotTokenReader, SlackBotTokenSealer
{
  public constructor(private readonly cipher: SecretCipher) {}

  seal(token: string, target: SlackBotTokenTarget): EncryptedSecretValue {
    return this.cipher.encrypt(token, slackBotTokenAad(target));
  }

  read(installation: SlackInstallationEntity): string {
    if (installation.credential.status !== "active") {
      throw slackInstallationRevoked();
    }
    return this.cipher.decrypt(
      installation.credential.botToken,
      slackBotTokenAad({
        installationId: installation.id,
        credentialVersion: installation.credentialVersion,
      }),
    );
  }
}
