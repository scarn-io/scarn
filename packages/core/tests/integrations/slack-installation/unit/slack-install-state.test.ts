/**
 * The signed Slack install `state` (decision 7 of
 * `docs/plans/slack-integration.md`): HMAC-signed, 10-minute expiry, a
 * fresh nonce each time.
 */
import { describe, expect, test } from "bun:test";
import {
  SLACK_INSTALL_STATE_TTL_MS,
  signSlackInstallState,
  verifySlackInstallState,
} from "@/integrations/slack-installation/domain/slack-install-state";

const secret = "state-secret";
const now = new Date("2026-12-09T12:00:00Z");
const claims = {
  actorId: "actor",
  projectId: "project",
  returnTo: "/settings",
};

const reasonOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return (error as { reason?: unknown }).reason;
  }
  throw new Error("expected a throw");
};

describe("Slack install state", () => {
  test("round-trips its claims with a fresh nonce and a 10-minute expiry", () => {
    const first = signSlackInstallState(claims, { secret, now });
    const second = signSlackInstallState(claims, { secret, now });

    const verified = verifySlackInstallState(first, { secret, now });
    expect(verified).toMatchObject({
      ...claims,
      exp: now.getTime() + SLACK_INSTALL_STATE_TTL_MS,
    });
    expect(verified.nonce).not.toBe(
      verifySlackInstallState(second, { secret, now }).nonce,
    );
  });

  test("is refused once expired", () => {
    const state = signSlackInstallState(claims, { secret, now });
    const later = new Date(now.getTime() + SLACK_INSTALL_STATE_TTL_MS + 1);

    expect(
      reasonOf(() => verifySlackInstallState(state, { secret, now: later })),
    ).toBe("expired");
  });

  test("is refused when signed with another secret or tampered with", () => {
    const state = signSlackInstallState(claims, { secret, now });
    const [payload, signature] = state.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload ?? "", "base64url").toString()),
        actorId: "someone-else",
      }),
    ).toString("base64url");

    expect(
      reasonOf(() => verifySlackInstallState(state, { secret: "other", now })),
    ).toBe("signature_mismatch");
    expect(
      reasonOf(() =>
        verifySlackInstallState(`${forged}.${signature ?? ""}`, {
          secret,
          now,
        }),
      ),
    ).toBe("signature_mismatch");
    expect(
      reasonOf(() => verifySlackInstallState("garbage", { secret, now })),
    ).toBe("malformed");
  });
});
