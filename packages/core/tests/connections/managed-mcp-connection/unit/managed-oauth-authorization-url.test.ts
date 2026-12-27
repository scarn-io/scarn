import { describe, expect } from "bun:test";
import type { ManagedOAuthServerMetadata } from "@/connections/managed-mcp-connection/application/oauth-provider";
import {
  RESERVED_AUTHORIZATION_PARAMS,
  managedOAuthAuthorizationUrl,
} from "@/connections/managed-mcp-connection/infra/managed-oauth-authorization-url";
import { concurrentTest } from "tests/utils";

const metadata: ManagedOAuthServerMetadata = {
  issuer: "https://auth.example.com",
  resource: "https://mcp.example.com/mcp",
  authorizationEndpoint: "https://auth.example.com/authorize",
  tokenEndpoint: "https://oauth2.example.com/token",
  revocationEndpoint: null,
  registrationEndpoint: null,
  issParameterSupported: false,
  tokenEndpointAuthMethods: ["client_secret_post"],
  scopesSupported: [],
};

const request = {
  metadata,
  clientId: "client-1",
  redirectUri: "https://app.scarn.test/api/oauth/mcp/callback",
  state: "state-1",
  pkceVerifier: "verifier-1",
  scopes: ["read"],
};

describe("managedOAuthAuthorizationUrl", () => {
  concurrentTest("adds a preset's authorization parameters", () => {
    const url = new URL(
      managedOAuthAuthorizationUrl({
        ...request,
        authorizationParams: { access_type: "offline", prompt: "consent" },
      }),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: "https://app.scarn.test/api/oauth/mcp/callback",
      state: "state-1",
      code_challenge: new Bun.CryptoHasher("sha256")
        .update("verifier-1")
        .digest("base64url"),
      code_challenge_method: "S256",
      resource: "https://mcp.example.com/mcp",
      scope: "read",
      access_type: "offline",
      prompt: "consent",
    });
  });

  concurrentTest("sends only the flow's parameters without any", () => {
    const url = new URL(managedOAuthAuthorizationUrl(request));
    expect([...url.searchParams.keys()].sort()).toEqual(
      [...RESERVED_AUTHORIZATION_PARAMS].sort(),
    );
  });

  for (const name of RESERVED_AUTHORIZATION_PARAMS) {
    concurrentTest(`refuses a parameter that overrides ${name}`, () => {
      expect(() =>
        managedOAuthAuthorizationUrl({
          ...request,
          authorizationParams: { [name]: "attacker" },
        }),
      ).toThrow(name);
    });
  }
});
