import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "@scarn/observability/logging";
import {
  SlackApiError,
  slackApiErrorCodeOf,
} from "@/integrations/slack-api/domain/slack-api-error";
import { FetchSlackWebApi } from "@/integrations/slack-api/infra/slack-web-api";
import {
  FAKE_SLACK_BOT_TOKEN,
  FAKE_SLACK_BOT_USER_ID,
  FAKE_SLACK_CLIENT_ID,
  FAKE_SLACK_CLIENT_SECRET,
  FAKE_SLACK_TEAM_ID,
  FakeSlack,
} from "../../support/fake-slack";

const token = FAKE_SLACK_BOT_TOKEN;

let slack: FakeSlack;
let logLines: string[];
let api: FetchSlackWebApi;

const captureLogger = () =>
  createLogger(
    { name: "slack-web-api-test", level: "debug" },
    { write: (line: string) => void logLines.push(line) },
  );

const failureOf = async (promise: Promise<unknown>): Promise<SlackApiError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SlackApiError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
};

beforeEach(() => {
  slack = new FakeSlack().start();
  slack.addChannel({
    id: "C1",
    name: "general",
    members: [FAKE_SLACK_BOT_USER_ID, "U1"],
  });
  slack.addChannel({ id: "C2", name: "random" });
  slack.addChannel({
    id: "G1",
    name: "secret",
    isPrivate: true,
    members: [FAKE_SLACK_BOT_USER_ID],
  });
  slack.addChannel({ id: "C3", name: "old", isArchived: true });
  slack.addUser({ id: "U1", displayName: "ada", realName: "Ada Lovelace" });
  logLines = [];
  api = new FetchSlackWebApi({
    baseUrl: slack.baseUrl,
    timeoutMs: 200,
    logger: captureLogger(),
  });
});

afterEach(async () => {
  await slack.stop();
});

describe("FetchSlackWebApi requests", () => {
  test("sends the bot token as a bearer header and the params as a form", async () => {
    const posted = await api.postMessage(token, {
      channel: "C1",
      text: "hello",
      threadTs: "1.000001",
      blocks: [{ type: "section" }],
    });

    expect(posted.channel).toBe("C1");
    expect(posted.ts).toBe(slack.messages[0]?.ts ?? "");
    const [call] = slack.callsTo("chat.postMessage");
    expect(call?.bearerToken).toBe(token);
    expect(call?.params).toEqual({
      channel: "C1",
      text: "hello",
      thread_ts: "1.000001",
      blocks: JSON.stringify([{ type: "section" }]),
    });
    expect(slack.messages[0]?.threadTs).toBe("1.000001");
  });

  test("exchanges an OAuth code with the client credentials as Basic auth", async () => {
    const access = await api.oauthV2Access({
      clientId: FAKE_SLACK_CLIENT_ID,
      clientSecret: FAKE_SLACK_CLIENT_SECRET,
      code: "valid-code",
      redirectUri: "https://example.test/callback",
    });

    expect(access).toMatchObject({
      accessToken: token,
      botUserId: FAKE_SLACK_BOT_USER_ID,
      teamId: FAKE_SLACK_TEAM_ID,
      teamName: "Fake Team",
      enterpriseId: null,
      isEnterpriseInstall: false,
    });
    const [call] = slack.callsTo("oauth.v2.access");
    expect(call?.authorization).toBe("basic");
    expect(call?.params).toEqual({
      code: "valid-code",
      redirect_uri: "https://example.test/callback",
    });
  });

  test("reads auth.test, users.info, reactions and channel joins", async () => {
    expect(await api.authTest(token)).toMatchObject({
      teamId: FAKE_SLACK_TEAM_ID,
      userId: FAKE_SLACK_BOT_USER_ID,
    });
    expect(await api.userInfo(token, "U1")).toEqual({
      id: "U1",
      displayName: "ada",
      realName: "Ada Lovelace",
      isBot: false,
      deleted: false,
    });
    await api.addReaction(token, {
      channel: "C1",
      timestamp: "1.000001",
      name: "eyes",
    });
    expect(slack.reactions).toHaveLength(1);
    expect(await api.joinConversation(token, "C2")).toMatchObject({
      id: "C2",
      isMember: true,
    });
    expect(await api.conversationInfo(token, "G1")).toEqual({
      id: "G1",
      name: "secret",
      isPrivate: true,
      isMember: true,
      isArchived: false,
    });
    const ephemeral = await api.postEphemeral(token, {
      channel: "C1",
      user: "U1",
      text: "hi",
    });
    expect(ephemeral.messageTs).toBe(slack.messages.at(-1)?.ts ?? "");
  });

  test("pages conversations.list through cursors", async () => {
    const first = await api.listConversations(token);
    expect(first.channels.map((channel) => channel.id)).toEqual(["C1", "C2"]);
    expect(first.nextCursor).not.toBeNull();

    const second = await api.listConversations(token, {
      cursor: first.nextCursor ?? undefined,
    });
    expect(second).toEqual({
      channels: [
        {
          id: "G1",
          name: "secret",
          isPrivate: true,
          isMember: true,
          isArchived: false,
        },
      ],
      nextCursor: null,
    });
    expect(slack.callsTo("conversations.list")[1]?.params).toMatchObject({
      cursor: first.nextCursor ?? "",
      types: "public_channel,private_channel",
      exclude_archived: "true",
    });
  });
});

describe("FetchSlackWebApi errors", () => {
  test.each([
    "invalid_auth",
    "account_inactive",
    "token_revoked",
    "not_in_channel",
    "channel_not_found",
    "is_archived",
    "already_reacted",
    "method_not_supported_for_channel_type",
    "restricted_action",
  ] as const)("maps Slack's ok:false %s to its code", async (error) => {
    slack.failNext("chat.postMessage", { kind: "slack_error", error });

    const failure = await failureOf(
      api.postMessage(token, { channel: "C1", text: "x" }),
    );

    expect(failure.failure).toEqual({
      kind: "slack_error",
      code: error,
      rawError: error,
    });
    expect(failure.code).toBe(error);
    expect(failure.method).toBe("chat.postMessage");
  });

  test("maps an unlisted Slack error to unknown and keeps the raw string", async () => {
    slack.failNext("reactions.add", {
      kind: "slack_error",
      error: "brand_new_error",
    });

    const failure = await failureOf(
      api.addReaction(token, { channel: "C1", timestamp: "1.1", name: "eyes" }),
    );

    expect(failure.failure).toEqual({
      kind: "slack_error",
      code: "unknown",
      rawError: "brand_new_error",
    });
    expect(slackApiErrorCodeOf("brand_new_error")).toBe("unknown");
  });

  test("maps the fake's own ok:false answers", async () => {
    expect(
      (await failureOf(api.postMessage(token, { channel: "C2", text: "x" })))
        .code,
    ).toBe("not_in_channel");
    expect((await failureOf(api.joinConversation(token, "G1"))).code).toBe(
      "method_not_supported_for_channel_type",
    );
    expect((await failureOf(api.authTest("xoxb-wrong"))).isAuthLost).toBe(true);
    expect(
      (
        await failureOf(
          api.oauthV2Access({
            clientId: FAKE_SLACK_CLIENT_ID,
            clientSecret: "wrong",
            code: "valid-code",
            redirectUri: "https://example.test/callback",
          }),
        )
      ).code,
    ).toBe("invalid_client_id");
  });

  test("surfaces Retry-After on a 429 as retryAfterMs without retrying", async () => {
    slack.failNext("chat.postMessage", {
      kind: "rate_limited",
      retryAfterSeconds: 7,
    });

    const failure = await failureOf(
      api.postMessage(token, { channel: "C1", text: "x" }),
    );

    expect(failure.failure).toEqual({
      kind: "rate_limited",
      retryAfterMs: 7000,
    });
    expect(failure.retryAfterMs).toBe(7000);
    expect(slack.callsTo("chat.postMessage")).toHaveLength(1);
    expect(slack.messages).toHaveLength(0);
  });

  test("reads a 429 without a usable Retry-After as null", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("", {
          status: 429,
          headers: { "retry-after": "soon" },
        }),
      )) as unknown as typeof fetch;
    const client = new FetchSlackWebApi({
      baseUrl: slack.baseUrl,
      fetch: fetchImpl,
    });

    const failure = await failureOf(client.authTest(token));

    expect(failure.failure).toEqual({
      kind: "rate_limited",
      retryAfterMs: null,
    });
  });

  test("maps a 5xx to server_error that may have been delivered", async () => {
    slack.failNext("chat.postMessage", { kind: "server_error", status: 503 });

    const failure = await failureOf(
      api.postMessage(token, { channel: "C1", text: "x" }),
    );

    expect(failure.failure).toEqual({
      kind: "server_error",
      status: 503,
      maybeDelivered: true,
    });
  });

  test("maps a refused connection to server_error that was not delivered", async () => {
    const baseUrl = slack.baseUrl;
    await slack.stop();
    const client = new FetchSlackWebApi({ baseUrl, timeoutMs: 1000 });

    const failure = await failureOf(client.authTest(token));

    expect(failure.failure).toEqual({
      kind: "server_error",
      status: null,
      maybeDelivered: false,
    });
  });

  test("times out a hung request as an unknown-outcome timeout", async () => {
    slack.failNext("chat.postMessage", { kind: "hang" });

    const startedAt = performance.now();
    const failure = await failureOf(
      api.postMessage(token, { channel: "C1", text: "x" }),
    );

    expect(failure.failure).toEqual({ kind: "timeout", maybeDelivered: true });
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  test("maps an unreadable 200 body to invalid_response", async () => {
    slack.failNext("auth.test", { kind: "invalid_json" });

    const failure = await failureOf(api.authTest(token));

    expect(failure.failure).toEqual({ kind: "invalid_response" });
  });

  test("defaults to a 10 s timeout", () => {
    expect(
      (new FetchSlackWebApi() as unknown as { timeoutMs: number }).timeoutMs,
    ).toBe(10_000);
  });
});

describe("FetchSlackWebApi secrecy", () => {
  test("keeps the token and the message body out of errors and logs", async () => {
    slack.failNext("chat.postMessage", {
      kind: "slack_error",
      error: "brand_new_error",
    });
    slack.failNext("chat.postMessage", { kind: "server_error" });
    slack.failNext("chat.postMessage", { kind: "rate_limited" });
    slack.failNext("chat.postMessage", { kind: "hang" });
    const text = "a very private message body";

    const failures: SlackApiError[] = [];
    for (let i = 0; i < 4; i++) {
      failures.push(
        await failureOf(api.postMessage(token, { channel: "C1", text })),
      );
    }

    expect(logLines).toHaveLength(4);
    for (const output of [
      ...failures.map(
        (failure) => `${failure.message} ${JSON.stringify(failure)}`,
      ),
      ...logLines,
    ]) {
      expect(output).not.toContain(token);
      expect(output).not.toContain(text);
    }
    expect(JSON.parse(logLines[0] ?? "{}")).toMatchObject({
      slackMethod: "chat.postMessage",
      status: 200,
      failure: "slack_error",
      code: "unknown",
    });
  });

  test("keeps the client secret out of an OAuth failure", async () => {
    const failure = await failureOf(
      api.oauthV2Access({
        clientId: FAKE_SLACK_CLIENT_ID,
        clientSecret: FAKE_SLACK_CLIENT_SECRET,
        code: "used-code",
        redirectUri: "https://example.test/callback",
      }),
    );

    expect(failure.code).toBe("invalid_code");
    expect(`${failure.message} ${logLines.join("")}`).not.toContain(
      FAKE_SLACK_CLIENT_SECRET,
    );
  });
});
