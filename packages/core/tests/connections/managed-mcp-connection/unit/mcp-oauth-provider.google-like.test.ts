import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  managedConnectionDefinitionOf,
  type ManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import { ManagedOAuthAttemptEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-attempt-entity";
import { parseGoogleIdentity } from "@/connections/managed-mcp-connection/infra/google-identity";
import { ManagedConnectionGuards } from "@/connections/managed-mcp-connection/infra/managed-connection-guards";
import { McpOAuthProvider } from "@/connections/managed-mcp-connection/infra/mcp-oauth-provider";
import { FakeMcpOAuth } from "tests/connections/support/fake-mcp-oauth";
import { InMemoryConfidentialClients } from "tests/connections/support/in-memory-confidential-clients";
import { encrypted, NOW } from "./mcp-oauth-provider-fixtures";

const CLIENT = {
  clientId: "fake-client.apps.example.test",
  clientSecret: "fake-google-secret",
  authMethod: "client_secret_post",
} as const;
const REDIRECT_URI = "https://app.scarn.test/api/oauth/callback";
const IDENTITY = {
  userId: "100000000000000000001",
  userName: "user@example.com",
  workspaceId: "unused",
  workspaceName: "unused",
};

/**
 * A Google-shaped confidential server (decisions 8, 11, 12): the issuer
 * listed with a trailing `/`, token and revocation endpoints on a second
 * origin, identity from the `id_token`, and refreshes that keep the refresh
 * token.
 */
describe("McpOAuthProvider against a Google-like server", () => {
  const fake = new FakeMcpOAuth({
    googleLike: true,
    confidentialClient: CLIENT,
    identity: IDENTITY,
  }).start();

  afterEach(() => {
    fake.reset();
  });

  afterAll(async () => {
    await fake.stop();
  });

  const providerFor = () => {
    const preset: ManagedConnectionPreset = {
      label: "Fake Google Docs",
      resource: fake.resource,
      issuerOrigin: fake.origin,
      clientRegistration: "confidential",
      discovery: { endpointOrigins: [fake.endpointOrigin] },
      authorizationParams: { access_type: "offline", prompt: "consent" },
      requireIssParameter: true,
      parseIdentity: parseGoogleIdentity,
      revokeReplacedGrants: true,
    };
    const { server } = managedConnectionDefinitionOf(
      "fake-google-docs",
      preset,
      "docs",
    );
    return new McpOAuthProvider({
      guardedFetch: new ManagedConnectionGuards({
        loopbackOrigins: [fake.origin, fake.endpointOrigin],
      }).for(server),
      timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
      server,
      preset,
      confidentialClients: new InMemoryConfidentialClients({
        "fake-google-docs": CLIENT,
      }),
    });
  };

  const attempt = () =>
    ManagedOAuthAttemptEntity.create({
      id: createUuidV7(),
      connectionId: createUuidV7(),
      projectId: createUuidV7(),
      kind: "connect",
      expectedGeneration: 0,
      actorUserId: createUuidV7(),
      binding: { kind: "browser", sessionDigest: "session-digest" },
      stateDigest: "state-digest",
      clientId: CLIENT.clientId,
      redirectUri: REDIRECT_URI,
      requestedScopes: [],
      encryptedPkceVerifier: encrypted,
      now: NOW,
    });

  test("connects, refreshes keeping the refresh token, and revokes", async () => {
    const provider = providerFor();
    const signIn = attempt();

    const metadata = await provider.discover();
    expect(metadata).toMatchObject({
      issuer: fake.origin,
      authorizationEndpoint: `${fake.origin}/authorize`,
      tokenEndpoint: `${fake.endpointOrigin}/token`,
      revocationEndpoint: `${fake.endpointOrigin}/token`,
    });

    const authorizationUrl = new URL(
      await provider.authorizationUrl({
        attempt: signIn,
        state: "state-1",
        pkceVerifier: "verifier-1",
      }),
    );
    expect(authorizationUrl.searchParams.get("access_type")).toBe("offline");
    expect(authorizationUrl.searchParams.get("prompt")).toBe("consent");

    const authorized = await fetch(authorizationUrl, { redirect: "manual" });
    const callback = new URL(authorized.headers.get("location") ?? "");
    expect(callback.searchParams.get("iss")).toBe(metadata.issuer);
    const exchanged = await provider.exchangeCode({
      attempt: signIn,
      code: callback.searchParams.get("code") ?? "",
      pkceVerifier: "verifier-1",
    });
    if (exchanged.status !== "succeeded") {
      throw new Error(`expected a grant, got ${JSON.stringify(exchanged)}`);
    }
    expect(exchanged.identity).toEqual({
      userId: IDENTITY.userId,
      userName: IDENTITY.userName,
      workspaceId: null,
      workspaceName: null,
    });
    expect(fake.callsTo("token")[0]?.params["client_secret"]).toBe(
      CLIENT.clientSecret,
    );

    const grant = { clientId: CLIENT.clientId } as never;
    const refreshed = await provider.refresh({
      grant,
      credentials: exchanged.credentials,
    });
    if (refreshed.status !== "refreshed") {
      throw new Error(`expected a refresh, got ${JSON.stringify(refreshed)}`);
    }
    expect(refreshed.credentials.refreshToken).toBe(
      exchanged.credentials.refreshToken,
    );
    expect(refreshed.credentials.accessToken).not.toBe(
      exchanged.credentials.accessToken,
    );

    expect(
      await provider.revoke({ grant, credentials: refreshed.credentials }),
    ).toBe("accepted");
    expect(fake.callsTo("revoke")[0]?.params).toMatchObject({
      token: exchanged.credentials.refreshToken,
      client_secret: CLIENT.clientSecret,
    });
    expect(
      fake.calls
        .filter((call) => ["token", "refresh", "revoke"].includes(call.endpoint))
        .map((call) => call.endpoint),
    ).toEqual(["token", "refresh", "revoke"]);
  });

  test("an exchange whose id_token has no subject fails for want of an identity", async () => {
    const provider = providerFor();
    const signIn = attempt();
    const authorized = await fetch(
      await provider.authorizationUrl({
        attempt: signIn,
        state: "state-1",
        pkceVerifier: "verifier-1",
      }),
      { redirect: "manual" },
    );
    const code =
      new URL(authorized.headers.get("location") ?? "").searchParams.get(
        "code",
      ) ?? "";
    fake.identity = { ...IDENTITY, userId: "" };

    try {
      expect(
        await provider.exchangeCode({
          attempt: signIn,
          code,
          pkceVerifier: "verifier-1",
        }),
      ).toEqual({ status: "failed", failureCode: "missing_identity" });
    } finally {
      fake.identity = IDENTITY;
    }
  });
});
