/**
 * An in-memory Slack Web API for tests: `Bun.serve` on a free port that
 * answers the methods `FetchSlackWebApi` calls, keeps channels, users,
 * members, posted messages and reactions, and records every call. Point the
 * client at `baseUrl`. `failNext` makes a method fail once (Slack `ok:false`,
 * 429, 5xx, a hang or an unreadable body).
 */

export const FAKE_SLACK_CLIENT_ID = "fake-client-id";
export const FAKE_SLACK_CLIENT_SECRET = "fake-client-secret";
export const FAKE_SLACK_SIGNING_SECRET = "fake-signing-secret";
export const FAKE_SLACK_BOT_TOKEN = "xoxb-fake-bot-token";
export const FAKE_SLACK_TEAM_ID = "T0FAKE";
export const FAKE_SLACK_BOT_USER_ID = "U0SCARN";

export type FakeSlackChannel = {
  id: string;
  name: string;
  isPrivate?: boolean;
  isArchived?: boolean;
  members?: string[];
};

export type FakeSlackUser = {
  id: string;
  displayName?: string;
  realName?: string;
  isBot?: boolean;
};

export type FakeSlackMessage = {
  channel: string;
  ts: string;
  text: string;
  threadTs: string | null;
  blocks: unknown[] | null;
  ephemeralUser: string | null;
};

export type FakeSlackCall = {
  method: string;
  params: Record<string, string>;
  authorization: "bearer" | "basic" | null;
  bearerToken: string | null;
};

export type FakeSlackFailure =
  | { kind: "slack_error"; error: string }
  | { kind: "rate_limited"; retryAfterSeconds?: number }
  | { kind: "server_error"; status?: number }
  | { kind: "hang" }
  | { kind: "invalid_json" };

type Handler = (params: Record<string, string>) => Response;

const ok = (body: Record<string, unknown> = {}): Response =>
  Response.json({ ok: true, ...body });

const slackError = (error: string): Response =>
  Response.json({ ok: false, error });

export class FakeSlack {
  readonly calls: FakeSlackCall[] = [];
  readonly messages: FakeSlackMessage[] = [];
  readonly reactions: { channel: string; timestamp: string; name: string }[] =
    [];
  botToken = FAKE_SLACK_BOT_TOKEN;
  /** The workspace `oauth.v2.access` and `auth.test` report; set a unique one per test. */
  teamId = FAKE_SLACK_TEAM_ID;
  oauthCodes = new Set<string>(["valid-code"]);
  /** Set by `apps.uninstall`; the bot token stops working after it. */
  uninstalled = false;

  private readonly channels = new Map<string, FakeSlackChannel>();
  private readonly users = new Map<string, FakeSlackUser>();
  private readonly failures = new Map<string, FakeSlackFailure[]>();
  private readonly hanging = new Set<() => void>();
  private server: ReturnType<typeof Bun.serve> | null = null;
  private tsCounter = 0;
  pageSize = 2;

  start(): this {
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch: (request) => this.handle(request),
    });
    return this;
  }

  async stop(): Promise<void> {
    for (const release of this.hanging) release();
    this.hanging.clear();
    await this.server?.stop(true);
    this.server = null;
  }

  get baseUrl(): string {
    if (!this.server) {
      throw new Error("FakeSlack is not running");
    }
    return `http://127.0.0.1:${String(this.server.port)}/api`;
  }

  addChannel(channel: FakeSlackChannel): void {
    this.channels.set(channel.id, { members: [], ...channel });
  }

  addUser(user: FakeSlackUser): void {
    this.users.set(user.id, user);
  }

  channel(id: string): FakeSlackChannel | undefined {
    return this.channels.get(id);
  }

  /** Makes the next call to `method` fail as given; queue several to fail repeatedly. */
  failNext(method: string, failure: FakeSlackFailure): void {
    this.failures.set(method, [...(this.failures.get(method) ?? []), failure]);
  }

  callsTo(method: string): FakeSlackCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = url.pathname.replace(/^\/api\//u, "");
    const params = Object.fromEntries(
      new URLSearchParams(await request.text()),
    );
    const header = request.headers.get("authorization");
    const bearerToken = header?.startsWith("Bearer ")
      ? header.slice("Bearer ".length)
      : null;
    this.calls.push({
      method,
      params,
      authorization: bearerToken
        ? "bearer"
        : header?.startsWith("Basic ")
          ? "basic"
          : null,
      bearerToken,
    });

    const failure = this.failures.get(method)?.shift();
    if (failure) {
      return this.failWith(failure);
    }

    const handler = this.handlers[method];
    if (!handler) {
      return slackError("unknown_method");
    }
    if (method === "oauth.v2.access") {
      return this.oauthAccess(header, params);
    }
    if (bearerToken === null) {
      return slackError("not_authed");
    }
    if (bearerToken !== this.botToken || this.uninstalled) {
      return slackError("invalid_auth");
    }
    return handler(params);
  }

  private failWith(failure: FakeSlackFailure): Promise<Response> | Response {
    switch (failure.kind) {
      case "slack_error":
        return slackError(failure.error);
      case "rate_limited":
        return new Response(
          JSON.stringify({ ok: false, error: "ratelimited" }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": String(failure.retryAfterSeconds ?? 30),
            },
          },
        );
      case "server_error":
        return new Response("upstream failure", {
          status: failure.status ?? 503,
        });
      case "invalid_json":
        return new Response("<html>not json</html>", { status: 200 });
      case "hang":
        return new Promise((resolve) => {
          const release = () => {
            resolve(new Response(null, { status: 504 }));
          };
          this.hanging.add(release);
        });
    }
  }

  private oauthAccess(
    header: string | null,
    params: Record<string, string>,
  ): Response {
    const expected = `Basic ${btoa(`${FAKE_SLACK_CLIENT_ID}:${FAKE_SLACK_CLIENT_SECRET}`)}`;
    if (header !== expected) {
      return slackError("invalid_client_id");
    }
    if (!params["code"] || !this.oauthCodes.delete(params["code"])) {
      return slackError("invalid_code");
    }
    return ok({
      access_token: this.botToken,
      token_type: "bot",
      scope: "app_mentions:read,chat:write",
      bot_user_id: FAKE_SLACK_BOT_USER_ID,
      app_id: "A0FAKE",
      team: { id: this.teamId, name: "Fake Team" },
      enterprise: null,
      is_enterprise_install: false,
      authed_user: { id: "U0ADMIN" },
    });
  }

  private channelJson(channel: FakeSlackChannel): Record<string, unknown> {
    return {
      id: channel.id,
      name: channel.name,
      is_private: channel.isPrivate ?? false,
      is_archived: channel.isArchived ?? false,
      is_member: (channel.members ?? []).includes(FAKE_SLACK_BOT_USER_ID),
    };
  }

  private nextTs(): string {
    this.tsCounter += 1;
    return `1700000000.${String(this.tsCounter).padStart(6, "0")}`;
  }

  private postable(id: string | undefined): FakeSlackChannel | Response {
    const channel = id ? this.channels.get(id) : undefined;
    if (!channel) return slackError("channel_not_found");
    if (channel.isArchived) return slackError("is_archived");
    if (!(channel.members ?? []).includes(FAKE_SLACK_BOT_USER_ID)) {
      return slackError("not_in_channel");
    }
    return channel;
  }

  private readonly handlers: Record<string, Handler> = {
    "oauth.v2.access": () => ok(),
    "auth.test": () =>
      ok({
        team_id: this.teamId,
        team: "Fake Team",
        user_id: FAKE_SLACK_BOT_USER_ID,
        bot_id: "B0SCARN",
        url: "https://fake.slack.com/",
      }),
    "chat.postMessage": (params) => {
      const channel = this.postable(params["channel"]);
      if (channel instanceof Response) return channel;
      const message: FakeSlackMessage = {
        channel: channel.id,
        ts: this.nextTs(),
        text: params["text"] ?? "",
        threadTs: params["thread_ts"] ?? null,
        blocks: params["blocks"]
          ? (JSON.parse(params["blocks"]) as unknown[])
          : null,
        ephemeralUser: null,
      };
      this.messages.push(message);
      return ok({ channel: message.channel, ts: message.ts });
    },
    "chat.postEphemeral": (params) => {
      const channel = this.postable(params["channel"]);
      if (channel instanceof Response) return channel;
      const user = params["user"] ?? "";
      if (!(channel.members ?? []).includes(user)) {
        return slackError("user_not_in_channel");
      }
      const ts = this.nextTs();
      this.messages.push({
        channel: channel.id,
        ts,
        text: params["text"] ?? "",
        threadTs: params["thread_ts"] ?? null,
        blocks: null,
        ephemeralUser: user,
      });
      return ok({ message_ts: ts });
    },
    "reactions.add": (params) => {
      const channel = this.postable(params["channel"]);
      if (channel instanceof Response) return channel;
      const reaction = {
        channel: channel.id,
        timestamp: params["timestamp"] ?? "",
        name: params["name"] ?? "",
      };
      if (
        this.reactions.some(
          (existing) =>
            existing.channel === reaction.channel &&
            existing.timestamp === reaction.timestamp &&
            existing.name === reaction.name,
        )
      ) {
        return slackError("already_reacted");
      }
      this.reactions.push(reaction);
      return ok();
    },
    "conversations.list": (params) => {
      const types = (params["types"] ?? "public_channel").split(",");
      const excludeArchived = params["exclude_archived"] === "true";
      const all = [...this.channels.values()].filter(
        (channel) =>
          types.includes(
            channel.isPrivate ? "private_channel" : "public_channel",
          ) &&
          !(excludeArchived && channel.isArchived) &&
          (!channel.isPrivate ||
            (channel.members ?? []).includes(FAKE_SLACK_BOT_USER_ID)),
      );
      const start = params["cursor"] ? Number(atob(params["cursor"])) : 0;
      if (Number.isNaN(start)) return slackError("invalid_cursor");
      const limit = Math.min(Number(params["limit"] ?? 100), this.pageSize);
      const page = all.slice(start, start + limit);
      const next =
        start + limit < all.length ? btoa(String(start + limit)) : "";
      return ok({
        channels: page.map((channel) => this.channelJson(channel)),
        response_metadata: { next_cursor: next },
      });
    },
    "conversations.info": (params) => {
      const channel = params["channel"]
        ? this.channels.get(params["channel"])
        : undefined;
      if (!channel) return slackError("channel_not_found");
      return ok({ channel: this.channelJson(channel) });
    },
    "conversations.join": (params) => {
      const channel = params["channel"]
        ? this.channels.get(params["channel"])
        : undefined;
      if (!channel) return slackError("channel_not_found");
      if (channel.isArchived) return slackError("is_archived");
      if (channel.isPrivate) {
        return slackError("method_not_supported_for_channel_type");
      }
      if (!(channel.members ?? []).includes(FAKE_SLACK_BOT_USER_ID)) {
        channel.members = [...(channel.members ?? []), FAKE_SLACK_BOT_USER_ID];
      }
      return ok({ channel: this.channelJson(channel) });
    },
    "apps.uninstall": (params) => {
      if (
        params["client_id"] !== FAKE_SLACK_CLIENT_ID ||
        params["client_secret"] !== FAKE_SLACK_CLIENT_SECRET
      ) {
        return slackError("invalid_client_id");
      }
      this.uninstalled = true;
      return ok();
    },
    "users.info": (params) => {
      const user = params["user"] ? this.users.get(params["user"]) : undefined;
      if (!user) return slackError("user_not_found");
      return ok({
        user: {
          id: user.id,
          name: user.displayName?.toLowerCase() ?? user.id,
          real_name: user.realName ?? "",
          is_bot: user.isBot ?? false,
          deleted: false,
          profile: {
            display_name: user.displayName ?? "",
            real_name: user.realName ?? "",
          },
        },
      });
    },
  };
}
