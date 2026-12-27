import { describe, expect } from "bun:test";
import { parseGoogleIdentity } from "@/connections/managed-mcp-connection/infra/google-identity";
import { GuardedFetch } from "@/connections/managed-mcp-connection/infra/guarded-fetch";
import {
  managedConnectionDefinitionFromPreset,
  requireManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { fetchMcpOAuthMetadata } from "@/connections/managed-mcp-connection/infra/mcp-oauth-metadata";
import { concurrentTest } from "tests/utils";
import authorizationServer from "../fixtures/google/authorization-server.json";
import docsProtectedResource from "../fixtures/google/docs-protected-resource.json";
import sheetsProtectedResource from "../fixtures/google/sheets-protected-resource.json";
import slidesProtectedResource from "../fixtures/google/slides-protected-resource.json";

const ISSUER_ORIGIN = "https://accounts.google.com";
const TOKEN_ORIGIN = "https://oauth2.googleapis.com";

const presets = [
  {
    key: "google-docs",
    product: "docs",
    scope: "documents",
    protectedResource: docsProtectedResource,
  },
  {
    key: "google-sheets",
    product: "sheets",
    scope: "spreadsheets",
    protectedResource: sheetsProtectedResource,
  },
  {
    key: "google-slides",
    product: "slides",
    scope: "presentations",
    protectedResource: slidesProtectedResource,
  },
] as const;

/** The Google Workspace presets (plan decisions 7-15) as the real resolver returns them. */
describe("Google Workspace presets", () => {
  for (const { key, product, scope, protectedResource } of presets) {
    const resource = `https://${product}mcp.googleapis.com/mcp/v1self`;

    concurrentTest(`${key} resolves to Google's ${product} server`, () => {
      const preset = requireManagedConnectionPreset(key);
      expect(preset.resource).toBe(resource);
      expect(preset.issuerOrigin).toBe(ISSUER_ORIGIN);
      expect(preset.clientRegistration).toBe("confidential");
      expect(preset.tokenEndpointAuthMethod).toBeUndefined();
      expect(preset.scopes).toEqual([
        "openid",
        "email",
        `https://www.googleapis.com/auth/${scope}`,
      ]);
      expect(preset.discovery).toEqual({ endpointOrigins: [TOKEN_ORIGIN] });
      expect(preset.authorizationParams).toEqual({
        access_type: "offline",
        prompt: "consent",
      });
      expect(preset.requireIssParameter).toBe(true);
      expect(preset.revokeReplacedGrants).toBe(true);
      expect(preset.removalUrl).toBe(
        "https://myaccount.google.com/connections",
      );
      expect(preset.parseIdentity).toBe(parseGoogleIdentity);
      expect(Object.keys(preset)).not.toContain("clientId");
      expect(Object.keys(preset)).not.toContain("clientSecret");
    });

    concurrentTest(`${key} asks for a scope its server advertises`, () => {
      const productScope = requireManagedConnectionPreset(key).scopes?.at(-1);
      expect<string[]>(protectedResource.scopes_supported).toContain(
        productScope ?? "missing",
      );
    });

    concurrentTest(
      `${key}'s definition passes discovery against the recorded metadata`,
      async () => {
        const { server } = managedConnectionDefinitionFromPreset(key);
        expect(server).toMatchObject({
          resource,
          issuerOrigin: ISSUER_ORIGIN,
          clientRegistration: "confidential",
          confidentialConnector: key,
          discovery: { endpointOrigins: [TOKEN_ORIGIN] },
        });
        const fetchImpl = (input: URL) =>
          Promise.resolve(
            new Response(
              JSON.stringify(
                input.origin === ISSUER_ORIGIN
                  ? authorizationServer
                  : protectedResource,
              ),
            ),
          );
        const guardedFetch = new GuardedFetch({
          allowedOrigins: [
            new URL(resource).origin,
            ISSUER_ORIGIN,
            TOKEN_ORIGIN,
          ],
          resolveHost: () => Promise.resolve(["104.18.10.10"]),
          fetchImpl: fetchImpl as typeof fetch,
        });
        const metadata = await fetchMcpOAuthMetadata(guardedFetch, server, {
          requireIssParameter:
            requireManagedConnectionPreset(key).requireIssParameter,
        });
        expect(metadata).toMatchObject({
          issuer: ISSUER_ORIGIN,
          resource,
          tokenEndpoint: `${TOKEN_ORIGIN}/token`,
          revocationEndpoint: `${TOKEN_ORIGIN}/revoke`,
          issParameterSupported: true,
        });
      },
    );
  }
});
