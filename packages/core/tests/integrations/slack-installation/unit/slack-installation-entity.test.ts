/**
 * `SlackInstallationEntity` install / reinstall / revoke and the bot token's
 * AAD binding (decisions 4–5 of `docs/plans/slack-integration.md`).
 */
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { slackBotTokenAad } from "@/integrations/slack-installation/domain/slack-bot-token-aad";
import {
  SlackInstallationEntity,
  type SlackInstallationGrant,
} from "@/integrations/slack-installation/domain/slack-installation-entity";
import { CipherSlackBotTokens } from "@/integrations/slack-installation/infra/cipher-slack-bot-tokens";
import { AesGcmSecretCipher } from "@/secrets/secret/infra/aes-gcm-secret-cipher";

const tokens = new CipherSlackBotTokens(
  new AesGcmSecretCipher({
    keys: new Map([[1, randomBytes(32)]]),
    currentKeyVersion: 1,
  }),
);

const grant = (
  overrides: Partial<SlackInstallationGrant> = {},
): SlackInstallationGrant => ({
  teamId: "T0TEAM",
  teamName: "Team",
  botUserId: "U0BOT",
  appId: "A0APP",
  scopes: ["app_mentions:read", "chat:write"],
  ...overrides,
});

const install = (token = "xoxb-first") =>
  SlackInstallationEntity.install({
    grant: grant(),
    seal: (target) => tokens.seal(token, target),
    installedByUserId: null,
  });

const errorOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
};

describe("SlackInstallationEntity", () => {
  test("install starts active at credential version 1 with a readable token", () => {
    const installation = install();

    expect(installation.status).toBe("active");
    expect(installation.credentialVersion).toBe(1);
    expect(installation.teamId).toBe("T0TEAM");
    expect(tokens.read(installation)).toBe("xoxb-first");
  });

  test("reinstall keeps the id, bumps the credential version and replaces the token", () => {
    const first = install();
    const userId = createUuidV7();

    const second = first.reinstall({
      grant: grant({ teamName: "Renamed", scopes: ["chat:write"] }),
      seal: (target) => tokens.seal("xoxb-second", target),
      installedByUserId: userId,
    });

    expect(second.id).toBe(first.id);
    expect(second.credentialVersion).toBe(2);
    expect(second.teamName).toBe("Renamed");
    expect(second.scopes).toEqual(["chat:write"]);
    expect(second.installedByUserId).toBe(userId);
    expect(tokens.read(second)).toBe("xoxb-second");
  });

  test("reinstall reactivates a revoked installation", () => {
    const revoked = install().revoke();

    const again = revoked.reinstall({
      grant: grant(),
      seal: (target) => tokens.seal("xoxb-again", target),
      installedByUserId: null,
    });

    expect(again.status).toBe("active");
    expect(again.credentialVersion).toBe(2);
    expect(tokens.read(again)).toBe("xoxb-again");
  });

  test("reinstall for another workspace is refused", () => {
    expect(
      errorOf(() =>
        install().reinstall({
          grant: grant({ teamId: "T0OTHER" }),
          seal: (target) => tokens.seal("xoxb-other", target),
          installedByUserId: null,
        }),
      ),
    ).toMatchObject({ code: "SLACK_INSTALLATION_TEAM_MISMATCH" });
  });

  test("revoke deletes the ciphertext; reading it is SLACK_INSTALLATION_REVOKED", () => {
    const revoked = install().revoke();

    expect(revoked.status).toBe("revoked");
    expect(revoked.credential).toEqual({ status: "revoked" });
    expect(errorOf(() => tokens.read(revoked))).toMatchObject({
      code: "SLACK_INSTALLATION_REVOKED",
      status: 409,
    });
  });
});

describe("bot token AAD", () => {
  test("binds the installation id and credential version, length-prefixed", () => {
    const installationId = createUuidV7();

    expect(slackBotTokenAad({ installationId, credentialVersion: 3 })).toBe(
      `slack-bot-token:v1|36:${installationId}|1:3`,
    );
  });

  test("a ciphertext moved to another installation does not decrypt", () => {
    const original = install();
    const other = SlackInstallationEntity.rehydrate({
      ...grant(),
      id: createUuidV7(),
      credentialVersion: 1,
      credential: original.credential,
      installedByUserId: null,
    });

    expect(() => tokens.read(other)).toThrow();
  });

  test("a ciphertext from before a reinstall does not decrypt under the new version", () => {
    const original = install();
    const bumped = SlackInstallationEntity.rehydrate({
      ...grant(),
      id: original.id,
      credentialVersion: 2,
      credential: original.credential,
      installedByUserId: null,
    });

    expect(() => tokens.read(bumped)).toThrow();
  });
});
