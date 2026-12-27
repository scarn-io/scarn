/**
 * HTTP connections that sign in with OAuth 2 (ADR 0040, plan decision 13):
 * a loopback fake OAuth provider (`/authorize`, `/token`, `/revoke`, with
 * the client authenticated by `client_secret_basic`) and a loopback fake REST
 * API that accepts only the provider's live access tokens.
 *
 * Covers connect → callback → confirm → ready,
 * the Bearer token sent (and redacted) on calls, a 401 that one forced
 * refresh fixes, a 401 after the refresh that needs reconnecting
 * (`token_rejected`), disconnect revoking through `revocationUrl`, a
 * provider that sends neither `expires_in` nor `refresh_token`, and key HTTP
 * connections working as before.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import { tokenRejectedMessage } from "@/connections/managed-mcp-connection/infra/http-mcp-adapter";
import { REDACTED } from "@/connections/managed-mcp-connection/infra/http-mcp-redaction";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";

const CLIENT_ID = "acme-client";
const CLIENT_SECRET = `acme-secret-${crypto.randomUUID()}`;
const API_KEY = `acme-key-${crypto.randomUUID()}`;

type ProviderCall = {
  path: string;
  params: Record<string, string>;
  authorization: string | null;
};

/**
 * A plain OAuth 2 provider and the API it signs in to, sharing the set of
 * live access tokens. `lenient` drops `expires_in` and `refresh_token` from
 * token responses; `rejectAll` makes the API answer every call with 401.
 */
const startFakes = () => {
  const live = new Set<string>();
  const codes = new Set<string>();
  const refreshTokens = new Set<string>();
  const providerCalls: ProviderCall[] = [];
  const apiAuthorizations: (string | null)[] = [];
  const state = { lenient: false, rejectAll: false };
  const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;
  const issue = () => {
    const accessToken = `acme-access-${randomBytes(12).toString("hex")}`;
    live.add(accessToken);
    if (state.lenient) {
      return { access_token: accessToken, token_type: "Bearer" };
    }
    const refreshToken = `acme-refresh-${randomBytes(12).toString("hex")}`;
    refreshTokens.add(refreshToken);
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refreshToken,
    };
  };

  const provider = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request): Promise<Response> => {
      const url = new URL(request.url);
      const params: Record<string, string> = Object.fromEntries(
        request.method === "POST"
          ? new URLSearchParams(await request.text())
          : url.searchParams,
      );
      const authorization = request.headers.get("authorization");
      providerCalls.push({ path: url.pathname, params, authorization });
      if (url.pathname === "/oauth/authorize") {
        const code = randomBytes(12).toString("hex");
        codes.add(code);
        const callback = new URL(params["redirect_uri"] ?? "");
        callback.searchParams.set("code", code);
        callback.searchParams.set("state", params["state"] ?? "");
        return new Response(null, {
          status: 302,
          headers: { location: callback.toString() },
        });
      }
      if (authorization !== basic) {
        return Response.json({ error: "invalid_client" }, { status: 401 });
      }
      if (url.pathname === "/oauth/revoke") {
        live.delete(params["token"] ?? "");
        refreshTokens.delete(params["token"] ?? "");
        return new Response(null, { status: 200 });
      }
      if (url.pathname !== "/oauth/token") {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      if (params["grant_type"] === "authorization_code") {
        if (!codes.delete(params["code"] ?? "")) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        return Response.json(issue());
      }
      if (
        params["grant_type"] === "refresh_token" &&
        refreshTokens.delete(params["refresh_token"] ?? "")
      ) {
        return Response.json(issue());
      }
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    },
  });

  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request): Response => {
      const authorization = request.headers.get("authorization");
      apiAuthorizations.push(authorization);
      const bearer = authorization?.replace(/^Bearer /, "") ?? "";
      const keyed = request.headers.get("x-api-key") === API_KEY;
      if (state.rejectAll || !(keyed || live.has(bearer))) {
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
      return Response.json({
        data: [{ id: "in_1" }],
        echoedAuthorization: authorization,
      });
    },
  });

  const providerOrigin = `http://127.0.0.1:${String(provider.port)}`;
  return {
    live,
    state,
    providerCalls,
    apiAuthorizations,
    providerOrigin,
    apiOrigin: `http://127.0.0.1:${String(api.port)}`,
    callsTo: (path: string) =>
      providerCalls.filter((call) => call.path === `/oauth/${path}`),
    stop: async () => {
      await provider.stop(true);
      await api.stop(true);
    },
  };
};

const listInvoices = {
  name: "list_invoices",
  description: "List invoices, newest first.",
  method: "GET" as const,
  path: "/invoices",
};

describe("HTTP connections that sign in with OAuth", () => {
  const fakes = startFakes();
  const harness = createManagedConnectionHarness({
    preset: null,
    loopbackOrigins: [fakes.providerOrigin, fakes.apiOrigin],
    httpAdapter: (guards) => new GuardedHttpMcpAdapter({ guards }),
  });
  const { apiClient, origin } = harness;
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const oauth = {
    authorizationUrl: `${fakes.providerOrigin}/oauth/authorize`,
    tokenUrl: `${fakes.providerOrigin}/oauth/token`,
    revocationUrl: `${fakes.providerOrigin}/oauth/revoke`,
    scopes: ["invoices.read"],
    authorizeParams: { prompt: "consent" },
    client: {
      clientId: CLIENT_ID,
      clientSecret: { project: "ACME_CLIENT_SECRET" },
    },
  };
  const body = {
    label: "Acme",
    baseUrl: `${fakes.apiOrigin}/v1`,
    operations: [listInvoices],
    oauth,
  };

  const http = (name: string) =>
    apiClient.api.projects({ projectId })["http-connections"]({ name });
  const headers = () => ({ ...owner.authHeaders, origin });
  const save = (name: string, each: object = body) =>
    http(name).put(each as typeof body, { headers: headers() });
  const call = async (name: string) => {
    const result = await unwrapAsync(
      http(name).call.post(
        { tool: "list_invoices", input: {} },
        { headers: headers() },
      ),
    );
    const text = result.content
      .map((block) => (typeof block["text"] === "string" ? block["text"] : ""))
      .join("\n");
    return { isError: result.isError, text };
  };
  const stateOf = async (connectionId: string) =>
    await harness.getConnection(owner, projectId, connectionId);

  /** Saves `name`, connects it through the provider and confirms the candidate. */
  const connectToReady = async (name: string) => {
    await unwrapAsync(save(name));
    const started = await unwrapAsync(
      http(name).connect.post(undefined, { headers: headers() }),
    );
    const callbackUrl = await harness.authorize(started.authorizationUrl);
    const { location } = await harness.callback(callbackUrl, owner.authHeaders);
    expect(location.searchParams.get("error")).toBeNull();
    const pending = await stateOf(started.connectionId);
    const candidate = pending.candidate;
    if (!candidate) throw new Error("expected a candidate");
    const ready = await unwrapAsync(
      harness
        .connections(projectId)({ connectionId: started.connectionId })
        .candidate.confirm.post(
          {
            candidateId: candidate.id,
            fingerprint: candidate.fingerprint,
            expectedVersion: pending.version,
          },
          { headers: headers() },
        ),
    );
    return { ...started, ready };
  };

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("http-oauth-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    for (const [name, value] of [
      ["ACME_CLIENT_SECRET", CLIENT_SECRET],
      ["ACME_API_KEY", API_KEY],
    ] as const) {
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .secrets.post({ name, value }, { headers: owner.authHeaders }),
      );
    }
  });

  afterAll(async () => {
    await fakes.stop();
    await harness.fake.stop();
  });

  test("connect → callback → ready, then calls send the token as Bearer, redacted", async () => {
    const { connectionId, authorizationUrl, ready } =
      await connectToReady("acme");

    expect(ready).toMatchObject({ state: "ready", kind: "http" });
    const authorize = new URL(authorizationUrl);
    expect(authorize.origin + authorize.pathname).toBe(oauth.authorizationUrl);
    expect(authorize.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(authorize.searchParams.get("scope")).toBe("invoices.read");
    expect(authorize.searchParams.get("prompt")).toBe("consent");
    expect(authorize.searchParams.get("resource")).toBeNull();
    expect(authorize.searchParams.get("client_secret")).toBeNull();
    const [exchange] = fakes.callsTo("token");
    expect(exchange?.params["resource"]).toBeUndefined();

    fakes.apiAuthorizations.length = 0;
    const { isError, text } = await call("acme");

    expect(isError).toBe(false);
    expect(text).toContain("in_1");
    expect(text).toContain(REDACTED);
    const [sent] = fakes.apiAuthorizations;
    expect(sent).toMatch(/^Bearer acme-access-/);
    expect(text).not.toContain(sent?.slice("Bearer ".length) ?? "");
    expect(JSON.stringify(await stateOf(connectionId))).not.toContain(
      CLIENT_SECRET,
    );
  });

  test("a 401 gets one forced refresh and the call is sent again", async () => {
    const { connectionId } = await connectToReady("acme-refresh");
    await call("acme-refresh");
    const refreshesBefore = fakes
      .callsTo("token")
      .filter((each) => each.params["grant_type"] === "refresh_token").length;
    fakes.live.clear();
    fakes.apiAuthorizations.length = 0;

    const { isError, text } = await call("acme-refresh");

    expect(isError).toBe(false);
    expect(text).toContain("in_1");
    const refreshes = fakes
      .callsTo("token")
      .filter((each) => each.params["grant_type"] === "refresh_token");
    expect(refreshes).toHaveLength(refreshesBefore + 1);
    expect(fakes.apiAuthorizations).toHaveLength(2);
    expect(fakes.apiAuthorizations[0]).not.toBe(fakes.apiAuthorizations[1]);
    expect(await stateOf(connectionId)).toMatchObject({ state: "ready" });
  });

  test("a 401 after the refresh needs reconnecting, with the fixed message", async () => {
    const { connectionId } = await connectToReady("acme-rejected");
    fakes.state.rejectAll = true;
    try {
      const { isError, text } = await call("acme-rejected");

      expect(isError).toBe(true);
      expect(text).toContain(tokenRejectedMessage("Acme"));
      expect(await stateOf(connectionId)).toMatchObject({
        state: "reconnect_required",
        reasonCode: "token_rejected",
      });
      const { error } = await http("acme-rejected").call.post(
        { tool: "list_invoices", input: {} },
        { headers: headers() },
      );
      expect(error?.status).toBe(409);
    } finally {
      fakes.state.rejectAll = false;
    }

    const again = await unwrapAsync(
      http("acme-rejected").connect.post(undefined, { headers: headers() }),
    );
    expect(again.connectionId).toBe(connectionId);
    const callbackUrl = await harness.authorize(again.authorizationUrl);
    const { location } = await harness.callback(callbackUrl, owner.authHeaders);
    expect(location.searchParams.get("error")).toBeNull();
    expect((await stateOf(connectionId)).candidate).not.toBeNull();
  });

  test("disconnect revokes the refresh token through revocationUrl", async () => {
    const { connectionId } = await connectToReady("acme-disconnect");
    const revokesBefore = fakes.callsTo("revoke").length;

    const disconnected = await harness.disconnect(
      owner,
      projectId,
      connectionId,
    );

    expect(disconnected).toMatchObject({
      connection: { state: "disconnected" },
      revocation: "accepted",
    });
    const revokes = fakes.callsTo("revoke").slice(revokesBefore);
    expect(revokes).toHaveLength(1);
    expect(revokes[0]?.params).toMatchObject({
      token_type_hint: "refresh_token",
      client_id: CLIENT_ID,
    });
    expect(revokes[0]?.params["token"]).toMatch(/^acme-refresh-/);
  });

  test("a provider without expires_in or refresh_token: a 401 needs reconnecting at once, and disconnect revokes the access token", async () => {
    fakes.state.lenient = true;
    try {
      const { connectionId, ready } = await connectToReady("acme-lite");
      expect(ready).toMatchObject({ state: "ready" });
      expect((await call("acme-lite")).isError).toBe(false);

      const refreshesBefore = fakes
        .callsTo("token")
        .filter((each) => each.params["grant_type"] === "refresh_token").length;
      fakes.live.clear();
      const { isError, text } = await call("acme-lite");

      expect(isError).toBe(true);
      expect(text).toContain(tokenRejectedMessage("Acme"));
      expect(
        fakes
          .callsTo("token")
          .filter((each) => each.params["grant_type"] === "refresh_token"),
      ).toHaveLength(refreshesBefore);
      expect(await stateOf(connectionId)).toMatchObject({
        state: "reconnect_required",
        reasonCode: "token_rejected",
      });

      const revokesBefore = fakes.callsTo("revoke").length;
      await harness.disconnect(owner, projectId, connectionId);
      const [revoke] = fakes.callsTo("revoke").slice(revokesBefore);
      expect(revoke?.params).toMatchObject({
        token_type_hint: "access_token",
      });
      expect(revoke?.params["token"]).toMatch(/^acme-access-/);
    } finally {
      fakes.state.lenient = false;
    }
  });

  test("a key HTTP connection works as before and has nothing to connect", async () => {
    await unwrapAsync(
      save("acme-key", {
        label: "Acme",
        baseUrl: `${fakes.apiOrigin}/v1`,
        operations: [listInvoices],
        headers: { "X-Api-Key": "{token}" },
        fields: { token: { project: "ACME_API_KEY" } },
      }),
    );

    const { isError, text } = await call("acme-key");
    expect(isError).toBe(false);
    expect(text).toContain("in_1");

    const { error } = await http("acme-key").connect.post(undefined, {
      headers: headers(),
    });
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({
      code: "MANAGED_CONNECTION_NOT_OAUTH",
    });
  });

  test("connect refuses a missing connection and an MCP one", async () => {
    const missing = await http("nope").connect.post(undefined, {
      headers: headers(),
    });
    expect(missing.error?.status).toBe(404);

    await harness.seedFakeConnection(projectId);
    const mcp = await http("notion").connect.post(undefined, {
      headers: headers(),
    });
    expect(mcp.error?.status).toBe(409);
    expect(mcp.error?.value).toMatchObject({
      code: "MANAGED_CONNECTION_NOT_HTTP",
    });
  });
});
