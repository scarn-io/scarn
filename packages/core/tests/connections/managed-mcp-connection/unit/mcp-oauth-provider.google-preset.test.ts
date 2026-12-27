import { afterAll, describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  managedConnectionDefinitionOf,
  type ManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import { ManagedOAuthAttemptEntity } from "@/connections/managed-mcp-connection/domain/managed-oauth-attempt-entity";
import { ManagedConnectionGuards } from "@/connections/managed-mcp-connection/infra/managed-connection-guards";
import { requireManagedConnectionPreset } from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { McpOAuthProvider } from "@/connections/managed-mcp-connection/infra/mcp-oauth-provider";
import { FakeMcpOAuth } from "tests/connections/support/fake-mcp-oauth";
import { InMemoryConfidentialClients } from "tests/connections/support/in-memory-confidential-clients";
import { encrypted, NOW } from "./mcp-oauth-provider-fixtures";

const CLIENT = {
  clientId: "fake-client.apps.example.test",
  clientSecret: "fake-google-secret",
  authMethod: "client_secret_post",
} as const;

/**
 * The real `google-docs` preset against the Google-like fake: only its
 * resource, issuer and endpoint origin point at the fake, so the
 * authorization URL shows what the preset itself asks Google for.
 */
describe("McpOAuthProvider with the google-docs preset", () => {
  const fake = new FakeMcpOAuth({
    googleLike: true,
    confidentialClient: CLIENT,
  }).start();

  afterAll(async () => {
    await fake.stop();
  });

  test("asks for offline access, consent and the preset's scopes", async () => {
    const real = requireManagedConnectionPreset("google-docs");
    const preset: ManagedConnectionPreset = {
      ...real,
      resource: fake.resource,
      issuerOrigin: fake.origin,
      discovery: { endpointOrigins: [fake.endpointOrigin] },
    };
    const { server } = managedConnectionDefinitionOf(
      "google-docs",
      preset,
      "docs",
    );
    const provider = new McpOAuthProvider({
      guardedFetch: new ManagedConnectionGuards({
        loopbackOrigins: [fake.origin, fake.endpointOrigin],
      }).for(server),
      timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
      server,
      preset,
      confidentialClients: new InMemoryConfidentialClients({
        "google-docs": CLIENT,
      }),
    });
    const attempt = ManagedOAuthAttemptEntity.create({
      id: createUuidV7(),
      connectionId: createUuidV7(),
      projectId: createUuidV7(),
      kind: "connect",
      expectedGeneration: 0,
      actorUserId: createUuidV7(),
      binding: { kind: "browser", sessionDigest: "session-digest" },
      stateDigest: "state-digest",
      clientId: CLIENT.clientId,
      redirectUri: "https://app.scarn.test/api/oauth/callback",
      requestedScopes: server.scopes ?? [],
      encryptedPkceVerifier: encrypted,
      now: NOW,
    });

    const url = new URL(
      await provider.authorizationUrl({
        attempt,
        state: "state-1",
        pkceVerifier: "verifier-1",
      }),
    );

    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/documents",
    );
    expect(url.searchParams.get("client_id")).toBe(CLIENT.clientId);
  });
});
