import { describe, expect, test } from "bun:test";
import {
  signSlackRequest,
  verifySlackSignature,
} from "@/integrations/slack-events/domain/verify-slack-signature";

const SECRET = "8f742231b10e8888abcd99yyyzzz85a5";
const NOW = new Date("2026-12-09T12:00:00Z");
const nowSeconds = Math.floor(NOW.getTime() / 1000);
const BODY =
  '{"token":"x","team_id":"T0EXAMPLE","type":"event_callback","event_id":"Ev01"}';

const verify = (
  overrides: Partial<Parameters<typeof verifySlackSignature>[0]> = {},
) => {
  const timestamp = nowSeconds;
  return verifySlackSignature({
    rawBody: BODY,
    timestampHeader: String(timestamp),
    signatureHeader: signSlackRequest({
      rawBody: BODY,
      timestamp,
      signingSecret: SECRET,
    }),
    signingSecret: SECRET,
    now: NOW,
    ...overrides,
  });
};

describe("verifySlackSignature", () => {
  test("accepts Slack's documented example", () => {
    const body =
      "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c";
    expect(
      verifySlackSignature({
        rawBody: body,
        timestampHeader: "1531420618",
        signatureHeader:
          "v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503",
        signingSecret: SECRET,
        now: new Date(1531420618 * 1000),
      }),
    ).toEqual({ valid: true });
  });

  test("accepts a fresh, correctly signed body", () => {
    expect(verify()).toEqual({ valid: true });
  });

  test("rejects a body changed by one byte", () => {
    expect(verify({ rawBody: BODY.replace("Ev01", "Ev02") })).toEqual({
      valid: false,
      reason: "mismatch",
    });
  });

  test("rejects a signature made with another secret", () => {
    expect(verify({ signingSecret: "another-secret" })).toEqual({
      valid: false,
      reason: "mismatch",
    });
  });

  test("rejects a timestamp more than 5 minutes old or ahead", () => {
    const sign = (timestamp: number) => ({
      timestampHeader: String(timestamp),
      signatureHeader: signSlackRequest({
        rawBody: BODY,
        timestamp,
        signingSecret: SECRET,
      }),
    });
    expect(verify(sign(nowSeconds - 301))).toEqual({
      valid: false,
      reason: "stale_timestamp",
    });
    expect(verify(sign(nowSeconds + 301))).toEqual({
      valid: false,
      reason: "stale_timestamp",
    });
    expect(verify(sign(nowSeconds - 299))).toEqual({ valid: true });
  });

  test("rejects missing or malformed headers", () => {
    expect(verify({ signatureHeader: null })).toEqual({
      valid: false,
      reason: "missing_header",
    });
    expect(verify({ timestampHeader: null })).toEqual({
      valid: false,
      reason: "missing_header",
    });
    expect(verify({ timestampHeader: "soon" })).toEqual({
      valid: false,
      reason: "malformed",
    });
    expect(verify({ signatureHeader: "v1=abcd" })).toEqual({
      valid: false,
      reason: "malformed",
    });
    expect(verify({ signatureHeader: "v0=" })).toEqual({
      valid: false,
      reason: "mismatch",
    });
  });
});
