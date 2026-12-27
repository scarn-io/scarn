import type { FakeMcpIdentity } from "./fake-mcp-oauth-options";

/**
 * The parts of {@link FakeMcpOAuth} that make it look like Google's hosted
 * MCP servers (fetched 2026-12): protected-resource metadata lists the issuer
 * with a trailing `/` while authorization-server metadata names it without
 * one; the token and revocation endpoints are on a second origin
 * (`oauth2.googleapis.com` next to `accounts.google.com`); the token
 * response carries an OIDC `id_token`; and a refresh never returns a new
 * refresh token.
 */
export class FakeMcpGoogle {
  private server: ReturnType<typeof Bun.serve> | null = null;

  start(handle: (request: Request) => Promise<Response>): void {
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: handle,
    });
  }

  async stop(): Promise<void> {
    await this.server?.stop(true);
    this.server = null;
  }

  /** The origin `/token` (also the revocation endpoint) is served on. */
  get endpointOrigin(): string {
    if (!this.server) {
      throw new Error("Fake Google endpoint server is not running");
    }
    return `http://127.0.0.1:${String(this.server.port)}`;
  }

  /** The endpoints laid over the fake's authorization-server metadata. */
  endpoints(): Record<string, string> {
    return {
      token_endpoint: `${this.endpointOrigin}/token`,
      revocation_endpoint: `${this.endpointOrigin}/token`,
    };
  }
}

const base64url = (value: string): string =>
  Buffer.from(value, "utf8").toString("base64url");

/** The identity fields a token response from a fake of `shape` carries. */
export const fakeTokenIdentityFields = (
  shape: "notion" | "google" | "none",
  identity: FakeMcpIdentity,
  context: { issuer: string; clientId: string },
): Record<string, unknown> => {
  if (shape === "notion") {
    return {
      workspace_id: identity.workspaceId,
      workspace_name: identity.workspaceName,
      owner: {
        type: "user",
        user: { id: identity.userId, name: identity.userName },
      },
    };
  }
  if (shape === "none") {
    return {};
  }
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: context.issuer,
    azp: context.clientId,
    aud: context.clientId,
    sub: identity.userId,
    email: identity.userName,
    email_verified: true,
    iat,
    exp: iat + 3600,
  };
  return {
    id_token: [
      base64url(JSON.stringify({ alg: "RS256", kid: "fake", typ: "JWT" })),
      base64url(JSON.stringify(claims)),
      base64url("fake-signature"),
    ].join("."),
  };
};
