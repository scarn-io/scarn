import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import type { ManagedConnectionPreset } from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import {
  ManagedConfidentialClientCredentials,
  type ManagedConfidentialClients,
} from "@/connections/managed-mcp-connection/application/managed-confidential-clients";
import type { ManagedConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { ManagedOAuthAttemptEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-attempt-entity";
import { GuardedFetch } from "@/connections/managed-mcp-connection/infra/guarded-fetch";
import { requireManagedConnectionPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { McpOAuthProvider } from "@/connections/managed-mcp-connection/infra/mcp-oauth-provider";
import { InMemoryConfidentialClients } from "tests/connections/support/in-memory-confidential-clients";
import { concurrentTest } from "tests/utils";
import { encrypted, NOW } from "./mcp-oauth-provider-fixtures";

const ISSUER = "https://github.com";
const RESOURCE = "https://api.githubcopilot.com/mcp";
const CLIENT_ID = "Iv1.client id";
const SECRET = "s3cret: with spaces & symbols/+=";

const SERVER: ManagedConnectionServer = {
  resource: RESOURCE,
  issuerOrigin: ISSUER,
  clientRegistration: "confidential",
  confidentialConnector: "github",
};

/** GitHub's metadata (checked 2026-12-15): no auth methods advertised. */
const AUTHORIZATION_SERVER = {
  issuer: `${ISSUER}/login/oauth`,
  authorization_endpoint: `${ISSUER}/login/oauth/authorize`,
  token_endpoint: `${ISSUER}/login/oauth/access_token`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
};

const TOKEN_RESPONSE = {
  access_token: "access-1",
  token_type: "bearer",
  expires_in: 28800,
  refresh_token: "refresh-1",
  scope: "",
};

type Request = { url: string; body: URLSearchParams; headers: Headers };

const providerWith = (options: {
  preset?: Partial<ManagedConnectionPreset>;
  metadata?: Record<string, unknown>;
  clients?: ManagedConfidentialClients;
  token?: () => Response;
}) => {
  const requests: Request[] = [];
  const fetchImpl = (input: URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (input.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return Promise.resolve(
        Response.json({
          resource: RESOURCE,
          authorization_servers: [`${ISSUER}/login/oauth`],
        }),
      );
    }
    if (input.pathname.startsWith("/.well-known/oauth-authorization-server")) {
      return Promise.resolve(
        Response.json({ ...AUTHORIZATION_SERVER, ...options.metadata }),
      );
    }
    requests.push({
      url: input.toString(),
      body: new URLSearchParams(body),
      headers: new Headers(init?.headers),
    });
    return Promise.resolve(
      options.token?.() ??
        Response.json(
          new URLSearchParams(body).has("token") ? {} : TOKEN_RESPONSE,
        ),
    );
  };
  const provider = new McpOAuthProvider({
    guardedFetch: new GuardedFetch({
      allowedOrigins: [ISSUER, "https://api.githubcopilot.com"],
      resolveHost: () => Promise.resolve(["140.82.112.3"]),
      fetchImpl: fetchImpl as typeof fetch,
    }),
    timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
    server: SERVER,
    preset: { ...requireManagedConnectionPreset("github-mcp"), ...options.preset },
    confidentialClients:
      options.clients ??
      new InMemoryConfidentialClients({
        github: { clientId: CLIENT_ID, clientSecret: SECRET },
      }),
  });
  return { provider, requests };
};

const attempt = (clientId = CLIENT_ID) =>
  ManagedOAuthAttemptEntity.create({
    id: createUuidV7(),
    connectionId: createUuidV7(),
    projectId: createUuidV7(),
    kind: "connect",
    expectedGeneration: 0,
    actorUserId: createUuidV7(),
    binding: { kind: "browser", sessionDigest: "session-digest" },
    stateDigest: "state-digest",
    clientId,
    redirectUri: "https://app.scarn.test/api/oauth/callback",
    requestedScopes: [],
    encryptedPkceVerifier: encrypted,
    now: NOW,
  });

const exchangeWith = (provider: McpOAuthProvider, clientId = CLIENT_ID) =>
  provider.exchangeCode({
    attempt: attempt(clientId),
    code: "code-1",
    pkceVerifier: "verifier-1",
  });

const refreshWith = (provider: McpOAuthProvider, clientId = CLIENT_ID) =>
  provider.refresh({
    grant: { clientId } as never,
    credentials: {
      accessToken: "access-0",
      tokenType: "bearer",
      accessExpiresAt: NOW,
      refreshToken: "refresh-0",
    },
  });

const formEncode = (value: string) =>
  encodeURIComponent(value).replace(/%20/gu, "+");

const BASIC = `Basic ${Buffer.from(
  `${formEncode(CLIENT_ID)}:${formEncode(SECRET)}`,
).toString("base64")}`;

describe("McpOAuthProvider with a confidential client", () => {
  concurrentTest(
    "client_secret_post sends the secret in the body, with no Authorization header",
    async () => {
      const { provider, requests } = providerWith({});

      expect(await exchangeWith(provider)).toMatchObject({
        status: "succeeded",
      });
      expect(await refreshWith(provider)).toMatchObject({
        status: "refreshed",
      });

      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.url).toBe(`${ISSUER}/login/oauth/access_token`);
        expect(request.body.get("client_id")).toBe(CLIENT_ID);
        expect(request.body.get("client_secret")).toBe(SECRET);
        expect(request.headers.get("authorization")).toBeNull();
      }
    },
  );

  concurrentTest(
    "client_secret_basic sends form-encoded credentials in the header, never in the body",
    async () => {
      const { provider, requests } = providerWith({
        preset: { tokenEndpointAuthMethod: "client_secret_basic" },
      });

      expect(await exchangeWith(provider)).toMatchObject({
        status: "succeeded",
      });
      expect(await refreshWith(provider)).toMatchObject({
        status: "refreshed",
      });

      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.headers.get("authorization")).toBe(BASIC);
        expect(request.body.get("client_secret")).toBeNull();
        expect(request.body.get("client_id")).toBe(CLIENT_ID);
      }
    },
  );

  concurrentTest(
    "with no preset method, basic is used when advertised and post otherwise",
    async () => {
      const basic = providerWith({
        preset: { tokenEndpointAuthMethod: undefined },
        metadata: {
          token_endpoint_auth_methods_supported: [
            "client_secret_post",
            "client_secret_basic",
          ],
        },
      });
      const post = providerWith({
        preset: { tokenEndpointAuthMethod: undefined },
        metadata: {
          token_endpoint_auth_methods_supported: ["client_secret_post"],
        },
      });
      const absent = providerWith({
        preset: { tokenEndpointAuthMethod: undefined },
      });

      await exchangeWith(basic.provider);
      await exchangeWith(post.provider);
      await exchangeWith(absent.provider);

      expect(basic.requests[0]?.headers.get("authorization")).toBe(BASIC);
      expect(post.requests[0]?.body.get("client_secret")).toBe(SECRET);
      expect(absent.requests[0]?.headers.get("authorization")).toBe(BASIC);
    },
  );

  concurrentTest(
    "metadata that only allows public clients is refused before anything is sent",
    async () => {
      const { provider, requests } = providerWith({
        metadata: { token_endpoint_auth_methods_supported: ["none"] },
      });

      expect(await exchangeWith(provider)).toMatchObject({ status: "failed" });
      expect(requests).toHaveLength(0);
    },
  );

  concurrentTest(
    "an unset client sends nothing: the exchange fails and the refresh isn't attempted",
    async () => {
      const { provider, requests } = providerWith({
        clients: new InMemoryConfidentialClients(),
      });

      expect(await exchangeWith(provider)).toEqual({
        status: "failed",
        failureCode: "client_configuration",
      });
      expect(await refreshWith(provider)).toEqual({ status: "not_attempted" });
      expect(requests).toHaveLength(0);
    },
  );

  concurrentTest(
    "a grant whose client the operator replaced never gets the new secret",
    async () => {
      const { provider, requests } = providerWith({});

      expect(await exchangeWith(provider, "old-client")).toEqual({
        status: "failed",
        failureCode: "client_configuration",
      });
      expect(await refreshWith(provider, "old-client")).toEqual({
        status: "client_rejected",
      });
      expect(requests).toHaveLength(0);
    },
  );

  concurrentTest(
    "a store that throws (an undecryptable secret) sends nothing and leaks nothing",
    async () => {
      const clients = new InMemoryConfidentialClients();
      clients.credentialsFor = () =>
        Promise.reject(new Error("decryption failed"));
      const { provider, requests } = providerWith({ clients });

      expect(await exchangeWith(provider)).toEqual({
        status: "failed",
        failureCode: "client_configuration",
      });
      expect(await refreshWith(provider)).toEqual({ status: "not_attempted" });
      expect(requests).toHaveLength(0);
    },
  );

  concurrentTest.each([
    ["bad_refresh_token", "rejected"],
    ["incorrect_client_credentials", "client_rejected"],
  ])(
    "GitHub's HTTP 200 %p is a %p refresh, and the result never carries the secret",
    async (error, status) => {
      const { provider } = providerWith({
        token: () =>
          Response.json({
            error,
            error_description: `echoing ${SECRET}`,
          }),
      });

      const result = await refreshWith(provider);

      expect(result).toEqual({ status } as never);
      expect(JSON.stringify(result)).not.toContain(SECRET);
    },
  );

  concurrentTest(
    "a failed exchange's result never carries the secret, even when the server echoes it",
    async () => {
      const { provider } = providerWith({
        token: () =>
          Response.json(
            { error: "invalid_request", error_description: SECRET },
            { status: 400 },
          ),
      });

      const result = await exchangeWith(provider);

      expect(result.status).toBe("failed");
      expect(JSON.stringify(result)).not.toContain(SECRET);
    },
  );
});

describe("ManagedConfidentialClientCredentials", () => {
  concurrentTest("keeps the secret out of JSON, strings and inspection", () => {
    const credentials = new ManagedConfidentialClientCredentials(
      CLIENT_ID,
      SECRET,
    );

    expect(JSON.stringify(credentials)).not.toContain(SECRET);
    expect(String(credentials)).not.toContain(SECRET);
    expect(Bun.inspect(credentials)).not.toContain(SECRET);
    expect(Object.values(credentials)).not.toContain(SECRET);
    expect(credentials.revealSecret()).toBe(SECRET);
  });
});
