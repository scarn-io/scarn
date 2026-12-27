import { describe, expect } from "bun:test";
import type { ManagedConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { GuardedFetch } from "@/connections/managed-mcp-connection/infra/guarded-fetch";
import {
  ManagedOAuthDiscoveryError,
  fetchMcpOAuthMetadata,
  isSameIssuer,
} from "@/connections/managed-mcp-connection/infra/mcp-oauth-metadata";
import { concurrentTest } from "tests/utils";
import authorizationServer from "../fixtures/google/authorization-server.json";
import docsProtectedResource from "../fixtures/google/docs-protected-resource.json";
import sheetsProtectedResource from "../fixtures/google/sheets-protected-resource.json";
import slidesProtectedResource from "../fixtures/google/slides-protected-resource.json";

const ISSUER_ORIGIN = "https://accounts.google.com";
const TOKEN_ORIGIN = "https://oauth2.googleapis.com";

const products = [
  ["docs", docsProtectedResource],
  ["sheets", sheetsProtectedResource],
  ["slides", slidesProtectedResource],
] as const;

const resourceOf = (product: string) =>
  `https://${product}mcp.googleapis.com/mcp/v1self`;

const discover = async (
  product: string,
  protectedResource: object,
  options: {
    endpointOrigins?: string[];
    authorizationServer?: Record<string, unknown>;
  } = {},
) => {
  const resource = resourceOf(product);
  const requests: string[] = [];
  const fetchImpl = (input: URL) => {
    requests.push(input.toString());
    const body =
      input.origin === ISSUER_ORIGIN
        ? { ...authorizationServer, ...options.authorizationServer }
        : protectedResource;
    return Promise.resolve(new Response(JSON.stringify(body)));
  };
  const server: ManagedConnectionServer = {
    resource,
    issuerOrigin: ISSUER_ORIGIN,
    clientRegistration: "confidential",
    confidentialConnector: `google-${product}`,
    ...(options.endpointOrigins === undefined
      ? {}
      : { discovery: { endpointOrigins: options.endpointOrigins } }),
  };
  const guardedFetch = new GuardedFetch({
    allowedOrigins: [
      new URL(resource).origin,
      ISSUER_ORIGIN,
      TOKEN_ORIGIN,
      "https://other.test",
    ],
    resolveHost: () => Promise.resolve(["104.18.10.10"]),
    fetchImpl: fetchImpl as typeof fetch,
  });
  try {
    return {
      metadata: await fetchMcpOAuthMetadata(guardedFetch, server, {
        requireIssParameter: true,
      }),
      requests,
    };
  } catch (caught) {
    return { error: caught, requests };
  }
};

describe("discovery against Google's recorded metadata", () => {
  for (const [product, protectedResource] of products) {
    concurrentTest(
      `${product} names its /mcp/v1self URL as the resource`,
      () => {
        expect(protectedResource.resource).toBe(resourceOf(product));
      },
    );

    concurrentTest(
      `${product} passes with oauth2.googleapis.com as an endpoint origin`,
      async () => {
        const { metadata, requests } = await discover(
          product,
          protectedResource,
          { endpointOrigins: [TOKEN_ORIGIN] },
        );
        expect(metadata).toMatchObject({
          issuer: ISSUER_ORIGIN,
          resource: resourceOf(product),
          authorizationEndpoint: `${ISSUER_ORIGIN}/o/oauth2/v2/auth`,
          tokenEndpoint: `${TOKEN_ORIGIN}/token`,
          revocationEndpoint: `${TOKEN_ORIGIN}/revoke`,
          issParameterSupported: true,
        });
        expect(requests).toEqual([
          `https://${product}mcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1self`,
          `${ISSUER_ORIGIN}/.well-known/oauth-authorization-server`,
        ]);
      },
    );

    concurrentTest(
      `${product} fails without an endpoint origin`,
      async () => {
        const { error } = await discover(product, protectedResource);
        expect(error).toBeInstanceOf(ManagedOAuthDiscoveryError);
        expect((error as Error).message).toBe(
          "Authorization server token_endpoint is not on the allowed origin",
        );
      },
    );
  }

  concurrentTest(
    "fails a revocation endpoint off every allowed origin",
    async () => {
      const { error } = await discover("docs", docsProtectedResource, {
        endpointOrigins: [TOKEN_ORIGIN],
        authorizationServer: {
          revocation_endpoint: "https://other.test/revoke",
        },
      });
      expect(error).toBeInstanceOf(ManagedOAuthDiscoveryError);
      expect((error as Error).message).toContain("revocation_endpoint");
    },
  );

  concurrentTest(
    "fails when the authorization server names an issuer with a path",
    async () => {
      const { error } = await discover("docs", docsProtectedResource, {
        endpointOrigins: [TOKEN_ORIGIN],
        authorizationServer: { issuer: `${ISSUER_ORIGIN}/tenant` },
      });
      expect((error as Error).message).toBe(
        "Authorization server metadata names a different issuer",
      );
    },
  );
});

describe("isSameIssuer", () => {
  concurrentTest.each([
    ["https://accounts.google.com", "https://accounts.google.com/"],
    ["https://accounts.google.com/", "https://accounts.google.com"],
    ["https://accounts.google.com", "https://accounts.google.com"],
    ["https://as.test/tenant", "https://as.test/tenant"],
  ])("accepts %s for %s", (named, listed) => {
    expect(isSameIssuer(named, listed)).toBe(true);
  });

  concurrentTest.each([
    ["https://accounts.google.com", "https://accounts.google.com//"],
    ["https://accounts.google.com", "https://accounts.google.com/o"],
    ["https://accounts.google.com/o", "https://accounts.google.com/o/"],
    ["https://accounts.google.com", "https://accounts.google.com/?a=1"],
    ["https://accounts.google.com", "https://accounts.google.com/#a"],
    ["https://accounts.google.com", "https://evil.google.com/"],
    ["https://accounts.google.com", "http://accounts.google.com/"],
    ["https://accounts.google.com", "https://accounts.google.com:8443/"],
    ["https://ACCOUNTS.google.com", "https://accounts.google.com/"],
    ["not a url", "not a url/"],
  ])("rejects %s for %s", (named, listed) => {
    expect(isSameIssuer(named, listed)).toBe(false);
  });
});
