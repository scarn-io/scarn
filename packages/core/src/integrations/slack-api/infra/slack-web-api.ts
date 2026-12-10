import type { Logger } from "@scarn/observability/logging";
import { z } from "zod";
import { slackOkFalseError } from "@scarn/core/lib/slack-ok-error";
import type {
  SlackAppsUninstallInput,
  SlackAuthTest,
  SlackChannel,
  SlackConversationPage,
  SlackListConversationsInput,
  SlackOAuthAccess,
  SlackOAuthAccessInput,
  SlackPostEphemeralInput,
  SlackPostMessageInput,
  SlackPostedMessage,
  SlackReactionInput,
  SlackUser,
  SlackWebApi,
} from "../application/slack-web-api";
import {
  SlackApiError,
  type SlackApiFailure,
  slackApiErrorCodeOf,
} from "../domain/slack-api-error";

const DEFAULT_BASE_URL = "https://slack.com/api";
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PAGE_LIMIT = 200;

type Params = Record<string, string | number | boolean | undefined>;

const oauthAccessSchema = z.object({
  access_token: z.string(),
  token_type: z.string(),
  scope: z.string().default(""),
  bot_user_id: z.string(),
  app_id: z.string(),
  team: z.object({ id: z.string(), name: z.string().nullish() }),
  enterprise: z.object({ id: z.string() }).nullish(),
  is_enterprise_install: z.boolean().default(false),
  authed_user: z.object({ id: z.string().nullish() }).nullish(),
});

const authTestSchema = z.object({
  team_id: z.string(),
  team: z.string().nullish(),
  user_id: z.string(),
  bot_id: z.string().nullish(),
  url: z.string().nullish(),
});

const postMessageSchema = z.object({ channel: z.string(), ts: z.string() });

const postEphemeralSchema = z.object({ message_ts: z.string() });

const channelSchema = z.object({
  id: z.string(),
  name: z.string().default(""),
  is_private: z.boolean().default(false),
  is_member: z.boolean().default(false),
  is_archived: z.boolean().default(false),
});

const channelPageSchema = z.object({
  channels: z.array(channelSchema),
  response_metadata: z.object({ next_cursor: z.string().nullish() }).nullish(),
});

const channelResultSchema = z.object({ channel: channelSchema });

const userSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string().nullish(),
    real_name: z.string().nullish(),
    is_bot: z.boolean().default(false),
    deleted: z.boolean().default(false),
    profile: z
      .object({
        display_name: z.string().nullish(),
        real_name: z.string().nullish(),
      })
      .nullish(),
  }),
});

const toChannel = (channel: z.infer<typeof channelSchema>): SlackChannel => ({
  id: channel.id,
  name: channel.name,
  isPrivate: channel.is_private,
  isMember: channel.is_member,
  isArchived: channel.is_archived,
});

const nonEmpty = (value: string | null | undefined): string | null =>
  value ? value : null;

/** `Retry-After` in milliseconds; Slack sends whole seconds. */
const retryAfterMsOf = (header: string | null): number | null => {
  if (header === null || !/^\d+$/u.test(header.trim())) {
    return null;
  }
  return Number(header.trim()) * 1000;
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const isTimeout = (error: Error): boolean =>
  error.name === "TimeoutError" || error.name === "AbortError";

const NOT_SENT_CODES = new Set(["ConnectionRefused", "ECONNREFUSED"]);

const wasNotSent = (error: Error & { code?: string }): boolean =>
  error.code !== undefined && NOT_SENT_CODES.has(error.code);

const formBody = (params: Params): URLSearchParams => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      body.set(key, String(value));
    }
  }
  return body;
};

/**
 * `SlackWebApi` over `fetch`: one form-encoded POST per call to
 * `{baseUrl}/{method}`, each bounded by `timeoutMs` (10 s by default). It
 * never retries or sleeps: a 429 surfaces Slack's `Retry-After` on the error
 * for the caller (the outbox) to schedule. Logs carry the method, HTTP status
 * and error code only, never a token or a request or response body.
 */
export class FetchSlackWebApi implements SlackWebApi {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Logger | null;

  public constructor(
    options: {
      baseUrl?: string;
      timeoutMs?: number;
      fetch?: typeof fetch;
      logger?: Logger;
    } = {},
  ) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/u, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? fetch;
    this.logger = options.logger ?? null;
  }

  public async oauthV2Access(
    input: SlackOAuthAccessInput,
  ): Promise<SlackOAuthAccess> {
    const body = await this.call(
      "oauth.v2.access",
      `Basic ${btoa(`${input.clientId}:${input.clientSecret}`)}`,
      { code: input.code, redirect_uri: input.redirectUri },
      oauthAccessSchema,
    );
    return {
      accessToken: body.access_token,
      tokenType: body.token_type,
      scope: body.scope,
      botUserId: body.bot_user_id,
      appId: body.app_id,
      teamId: body.team.id,
      teamName: nonEmpty(body.team.name),
      enterpriseId: body.enterprise?.id ?? null,
      isEnterpriseInstall: body.is_enterprise_install,
      authedUserId: nonEmpty(body.authed_user?.id),
    };
  }

  public async authTest(token: string): Promise<SlackAuthTest> {
    const body = await this.call(
      "auth.test",
      `Bearer ${token}`,
      {},
      authTestSchema,
    );
    return {
      teamId: body.team_id,
      team: nonEmpty(body.team),
      userId: body.user_id,
      botId: nonEmpty(body.bot_id),
      url: nonEmpty(body.url),
    };
  }

  public async postMessage(
    token: string,
    input: SlackPostMessageInput,
  ): Promise<SlackPostedMessage> {
    const body = await this.call(
      "chat.postMessage",
      `Bearer ${token}`,
      {
        channel: input.channel,
        text: input.text,
        thread_ts: input.threadTs,
        blocks: input.blocks ? JSON.stringify(input.blocks) : undefined,
        unfurl_links: input.unfurlLinks,
        unfurl_media: input.unfurlMedia,
      },
      postMessageSchema,
    );
    return { channel: body.channel, ts: body.ts };
  }

  public async postEphemeral(
    token: string,
    input: SlackPostEphemeralInput,
  ): Promise<{ messageTs: string }> {
    const body = await this.call(
      "chat.postEphemeral",
      `Bearer ${token}`,
      {
        channel: input.channel,
        user: input.user,
        text: input.text,
        thread_ts: input.threadTs,
        blocks: input.blocks ? JSON.stringify(input.blocks) : undefined,
      },
      postEphemeralSchema,
    );
    return { messageTs: body.message_ts };
  }

  public async addReaction(
    token: string,
    input: SlackReactionInput,
  ): Promise<void> {
    await this.call(
      "reactions.add",
      `Bearer ${token}`,
      { channel: input.channel, timestamp: input.timestamp, name: input.name },
      z.object({}),
    );
  }

  public async listConversations(
    token: string,
    input: SlackListConversationsInput = {},
  ): Promise<SlackConversationPage> {
    const body = await this.call(
      "conversations.list",
      `Bearer ${token}`,
      {
        cursor: input.cursor,
        limit: input.limit ?? DEFAULT_PAGE_LIMIT,
        types: (input.types ?? ["public_channel", "private_channel"]).join(","),
        exclude_archived: input.excludeArchived ?? true,
      },
      channelPageSchema,
    );
    return {
      channels: body.channels.map(toChannel),
      nextCursor: nonEmpty(body.response_metadata?.next_cursor),
    };
  }

  public async conversationInfo(
    token: string,
    channel: string,
  ): Promise<SlackChannel> {
    const body = await this.call(
      "conversations.info",
      `Bearer ${token}`,
      { channel },
      channelResultSchema,
    );
    return toChannel(body.channel);
  }

  public async joinConversation(
    token: string,
    channel: string,
  ): Promise<SlackChannel> {
    const body = await this.call(
      "conversations.join",
      `Bearer ${token}`,
      { channel },
      channelResultSchema,
    );
    return toChannel(body.channel);
  }

  public async userInfo(token: string, user: string): Promise<SlackUser> {
    const body = await this.call(
      "users.info",
      `Bearer ${token}`,
      { user },
      userSchema,
    );
    const { user: found } = body;
    return {
      id: found.id,
      displayName: nonEmpty(found.profile?.display_name),
      realName: nonEmpty(found.profile?.real_name) ?? nonEmpty(found.real_name),
      isBot: found.is_bot,
      deleted: found.deleted,
    };
  }

  public async appsUninstall(
    token: string,
    input: SlackAppsUninstallInput,
  ): Promise<void> {
    await this.call(
      "apps.uninstall",
      `Bearer ${token}`,
      { client_id: input.clientId, client_secret: input.clientSecret },
      z.object({}),
    );
  }

  private async call<T>(
    method: string,
    authorization: string,
    params: Params,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const startedAt = performance.now();
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/${method}`, {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/x-www-form-urlencoded; charset=utf-8",
        },
        body: formBody(params),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      throw this.fail(
        method,
        startedAt,
        null,
        isTimeout(cause)
          ? { kind: "timeout", maybeDelivered: true }
          : {
              kind: "server_error",
              status: null,
              maybeDelivered: !wasNotSent(cause),
            },
      );
    }

    if (response.status === 429) {
      await response.body?.cancel();
      throw this.fail(method, startedAt, response.status, {
        kind: "rate_limited",
        retryAfterMs: retryAfterMsOf(response.headers.get("retry-after")),
      });
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw this.fail(method, startedAt, response.status, {
        kind: "server_error",
        status: response.status,
        maybeDelivered: response.status >= 500,
      });
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      throw this.fail(
        method,
        startedAt,
        response.status,
        error instanceof Error && isTimeout(error)
          ? { kind: "timeout", maybeDelivered: true }
          : { kind: "server_error", status: null, maybeDelivered: true },
      );
    }

    const slackError = slackOkFalseError(text);
    if (slackError !== null) {
      throw this.fail(
        method,
        startedAt,
        response.status,
        slackError === "ratelimited"
          ? {
              kind: "rate_limited",
              retryAfterMs: retryAfterMsOf(response.headers.get("retry-after")),
            }
          : {
              kind: "slack_error",
              code: slackApiErrorCodeOf(slackError),
              rawError: slackError,
            },
      );
    }

    const parsed = schema.safeParse(parseJson(text));
    if (!parsed.success) {
      throw this.fail(method, startedAt, response.status, {
        kind: "invalid_response",
      });
    }
    return parsed.data;
  }

  private fail(
    method: string,
    startedAt: number,
    status: number | null,
    failure: SlackApiFailure,
  ): SlackApiError {
    this.logger?.warn(
      {
        slackMethod: method,
        status,
        failure: failure.kind,
        code: failure.kind === "slack_error" ? failure.code : undefined,
        durationMs: Math.round(performance.now() - startedAt),
      },
      "slack web api call failed",
    );
    return new SlackApiError(method, failure);
  }
}
