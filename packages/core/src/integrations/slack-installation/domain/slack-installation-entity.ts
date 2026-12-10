import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { EncryptedSecretValue } from "@scarn/core/secrets/secret/domain/encrypted-secret-value";
import type { SlackBotTokenTarget } from "./slack-bot-token-aad";

export const SLACK_INSTALLATION_STATUSES = ["active", "revoked"] as const;
export type SlackInstallationStatus =
  (typeof SLACK_INSTALLATION_STATUSES)[number];

/**
 * An installation's bot token: encrypted while active, gone once revoked.
 */
export type SlackInstallationCredential =
  { status: "active"; botToken: EncryptedSecretValue } | { status: "revoked" };

/** Encrypts the bot token for the given installation id and credential version. */
export type SealSlackBotToken = (
  target: SlackBotTokenTarget,
) => EncryptedSecretValue;

/** What Slack's `oauth.v2.access` says about the workspace and bot. */
export type SlackInstallationGrant = {
  teamId: string;
  teamName: string | null;
  botUserId: string;
  appId: string;
  scopes: readonly string[];
};

export type SlackInstallationEntityProps = SlackInstallationGrant & {
  id: UuidV7;
  credentialVersion: number;
  credential: SlackInstallationCredential;
  installedByUserId: UuidV7 | null;
  createdAt?: Date | null | undefined;
  updatedAt?: Date | null | undefined;
};

const required = (value: string, field: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new CoreValidationError(
      `Slack installation ${field} is required`,
      "SLACK_INSTALLATION_INVALID",
    );
  }
  return trimmed;
};

/**
 * The Slack app installed in one workspace (decision 4 of
 * `docs/plans/slack-integration.md`), shared by every project connected to
 * it. Holds the bot token only encrypted, bound to `id` and
 * `credentialVersion` (decision 5); `SlackBotTokenReader` is the only way to
 * read it.
 */
export class SlackInstallationEntity {
  public readonly id: UuidV7;
  public readonly teamId: string;
  public readonly teamName: string | null;
  public readonly botUserId: string;
  public readonly appId: string;
  public readonly scopes: readonly string[];
  public readonly credentialVersion: number;
  public readonly credential: SlackInstallationCredential;
  public readonly installedByUserId: UuidV7 | null;
  public readonly createdAt: Date | null | undefined;
  public readonly updatedAt: Date | null | undefined;

  private constructor(props: SlackInstallationEntityProps) {
    if (
      !Number.isInteger(props.credentialVersion) ||
      props.credentialVersion < 1
    ) {
      throw new CoreValidationError(
        "Slack installation credentialVersion must be a positive integer",
        "SLACK_INSTALLATION_INVALID",
      );
    }
    this.id = parseUuidV7(props.id);
    this.teamId = required(props.teamId, "teamId");
    this.teamName = props.teamName?.trim() || null;
    this.botUserId = required(props.botUserId, "botUserId");
    this.appId = required(props.appId, "appId");
    this.scopes = [...props.scopes];
    this.credentialVersion = props.credentialVersion;
    this.credential = props.credential;
    this.installedByUserId = props.installedByUserId
      ? parseUuidV7(props.installedByUserId)
      : null;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  /** A first install of the app in a workspace. */
  static install(input: {
    grant: SlackInstallationGrant;
    seal: SealSlackBotToken;
    installedByUserId: UuidV7 | null;
    id?: UuidV7 | undefined;
  }): SlackInstallationEntity {
    const id = input.id ?? createUuidV7();
    const credentialVersion = 1;
    return new SlackInstallationEntity({
      ...input.grant,
      id,
      credentialVersion,
      credential: {
        status: "active",
        botToken: input.seal({ installationId: id, credentialVersion }),
      },
      installedByUserId: input.installedByUserId,
    });
  }

  static rehydrate(
    props: SlackInstallationEntityProps,
  ): SlackInstallationEntity {
    return new SlackInstallationEntity(props);
  }

  get status(): SlackInstallationStatus {
    return this.credential.status;
  }

  get isActive(): boolean {
    return this.credential.status === "active";
  }

  /**
   * The app installed again in the same workspace: the new token replaces
   * the old one under the next credential version, so the old ciphertext no
   * longer decrypts, and a revoked installation becomes active again.
   */
  reinstall(input: {
    grant: SlackInstallationGrant;
    seal: SealSlackBotToken;
    installedByUserId: UuidV7 | null;
  }): SlackInstallationEntity {
    if (input.grant.teamId.trim() !== this.teamId) {
      throw new CoreValidationError(
        "A Slack reinstall must be for the same workspace",
        "SLACK_INSTALLATION_TEAM_MISMATCH",
      );
    }
    const credentialVersion = this.credentialVersion + 1;
    return new SlackInstallationEntity({
      ...input.grant,
      id: this.id,
      credentialVersion,
      credential: {
        status: "active",
        botToken: input.seal({ installationId: this.id, credentialVersion }),
      },
      installedByUserId: input.installedByUserId ?? this.installedByUserId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    });
  }

  /** The app removed from the workspace or its token revoked: the ciphertext is deleted. */
  revoke(): SlackInstallationEntity {
    return new SlackInstallationEntity({
      teamId: this.teamId,
      teamName: this.teamName,
      botUserId: this.botUserId,
      appId: this.appId,
      scopes: this.scopes,
      id: this.id,
      credentialVersion: this.credentialVersion,
      credential: { status: "revoked" },
      installedByUserId: this.installedByUserId,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    });
  }
}
