/**
 * An in-memory Slack Web API for tests: `Bun.serve` on a free port that
 * answers the methods `FetchSlackWebApi` calls (install and lifecycle only;
 * nothing sends with the bot token) and records every call. Point the
 * client at `baseUrl`. `failNext` makes a method fail once (Slack `ok:false`,
 * 429, 5xx, a hang or an unreadable body).
 */

export const FAKE_SLACK_CLIENT_ID = "fake-client-id";
export const FAKE_SLACK_CLIENT_SECRET = "fake-client-secret";
export const FAKE_SLACK_SIGNING_SECRET = "fake-signing-secret";
export const FAKE_SLACK_BOT_TOKEN = "xoxb-fake-bot-token";
export const FAKE_SLACK_TEAM_ID = "T0FAKE";
export const FAKE_SLACK_BOT_USER_ID = "U0SCARN";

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
  botToken = FAKE_SLACK_BOT_TOKEN;
  /** The workspace `oauth.v2.access` and `auth.test` report; set a unique one per test. */
  teamId = FAKE_SLACK_TEAM_ID;
  oauthCodes = new Set<string>(["valid-code"]);
  /** Set by `apps.uninstall`; the bot token stops working after it. */
  uninstalled = false;

  private readonly failures = new Map<string, FakeSlackFailure[]>();
  private readonly hanging = new Set<() => void>();
  private server: ReturnType<typeof Bun.serve> | null = null;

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
  };
}
