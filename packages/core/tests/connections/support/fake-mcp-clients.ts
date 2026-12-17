import {
  asOkTokenError,
  cimdDocumentAllows,
  json,
  redirectAllowed,
} from "./fake-mcp-http";
import type { FakeMcpRegistrations } from "./fake-mcp-registration";

export type FakeMcpClientMode = "cimd" | "dcr" | "supplied" | "confidential";

/** A client registered up front with a secret, as an operator would register Scarn. */
export type FakeMcpConfidentialClient = {
  clientId: string;
  clientSecret: string;
  /** The one token endpoint auth method metadata advertises and `/token` accepts. */
  authMethod: "client_secret_basic" | "client_secret_post";
};

/**
 * Which clients the fake OAuth server accepts and where they may redirect:
 * any CIMD document that allows the redirect, the clients `/register` issued,
 * or only the one pre-registered supplied client and its exact redirect.
 */
export class FakeMcpClients {
  readonly mode: FakeMcpClientMode;
  private readonly options: {
    registrations: FakeMcpRegistrations;
    fetchClientMetadata: (url: string) => Promise<Response>;
    strictRedirects: boolean;
    suppliedClient: { clientId: string; redirectUri: string } | null;
    confidentialClient: FakeMcpConfidentialClient | null;
    tokenErrorsAsOk: boolean;
  };

  constructor(mode: FakeMcpClientMode, options: FakeMcpClients["options"]) {
    this.mode = mode;
    this.options = options;
  }

  /** Whether `clientId` allows `redirectUri` at `/authorize`. */
  async allows(clientId: string, redirectUri: string): Promise<boolean> {
    const { registrations, fetchClientMetadata, strictRedirects } =
      this.options;
    switch (this.mode) {
      case "cimd":
        return await cimdDocumentAllows(
          fetchClientMetadata,
          clientId,
          redirectUri,
          strictRedirects,
        );
      case "dcr":
        return redirectAllowed(
          registrations.redirectUrisOf(clientId),
          redirectUri,
          strictRedirects,
        );
      case "supplied":
        return (
          this.knows(clientId) &&
          redirectUri === this.options.suppliedClient?.redirectUri
        );
      case "confidential":
        return this.knows(clientId);
    }
  }

  /** The mode a fake with `options` runs in. */
  static modeFor(options: {
    confidentialClient?: FakeMcpConfidentialClient | undefined;
    suppliedClient?: unknown;
    clientRegistration?: "cimd" | "dcr" | undefined;
  }): FakeMcpClientMode {
    if (options.confidentialClient !== undefined) return "confidential";
    if (options.suppliedClient !== undefined) return "supplied";
    return options.clientRegistration ?? "cimd";
  }

  /**
   * `/token`'s answer: `invalid_client` when the request doesn't authenticate
   * the confidential client, else `respond`'s, a 4xx turned into a 200 when
   * token errors are answered as GitHub does.
   */
  async answerToken(
    request: Request,
    params: Record<string, string>,
    respond: () => Promise<Response>,
  ): Promise<Response> {
    const response = this.authenticates(
      request.headers.get("authorization"),
      params,
    )
      ? await respond()
      : json(401, { error: "invalid_client" });
    return this.options.tokenErrorsAsOk
      ? await asOkTokenError(response)
      : response;
  }

  /** The confidential client's one auth method, when there is one. */
  get confidentialAuthMethod(): string | undefined {
    return this.options.confidentialClient?.authMethod;
  }

  /**
   * Whether a `/token` request authenticates the confidential client by its
   * one auth method; always true for public clients. A secret sent both ways,
   * or by the other method, is rejected (RFC 6749 §2.3).
   */
  authenticates(
    authorization: string | null,
    params: Record<string, string>,
  ): boolean {
    const client = this.options.confidentialClient;
    if (this.mode !== "confidential" || client === null) return true;
    const decode = (value: string) =>
      decodeURIComponent(value.replace(/\+/gu, " "));
    if (client.authMethod === "client_secret_post") {
      return (
        authorization === null &&
        params["client_secret"] === client.clientSecret
      );
    }
    if (params["client_secret"] !== undefined) return false;
    const match = /^Basic (.+)$/u.exec(authorization ?? "");
    if (!match?.[1]) return false;
    const [id, secret] = atob(match[1]).split(":");
    return (
      id !== undefined &&
      secret !== undefined &&
      decode(id) === client.clientId &&
      decode(secret) === client.clientSecret
    );
  }

  /**
   * Whether `/token` accepts `clientId`: any with CIMD, one `/register`
   * issued and hasn't forgotten with DCR, or the supplied client.
   */
  knows(clientId: string | undefined): boolean {
    switch (this.mode) {
      case "cimd":
        return true;
      case "dcr":
        return this.options.registrations.knows(clientId);
      case "supplied":
        return clientId === this.options.suppliedClient?.clientId;
      case "confidential":
        return clientId === this.options.confidentialClient?.clientId;
    }
  }
}
