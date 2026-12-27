import { InvariantViolationError } from "@scarn/core/lib/errors";
import { z } from "zod";
import type { HttpConnectionDefinition } from "./http-connection-definition";
import type { ManagedConnectionDiscovery } from "./managed-connection-discovery";

export const managedConnectionClientRegistrationValues = [
  "cimd",
  "dcr",
  "supplied",
  "confidential",
] as const;

export const managedConnectionClientRegistrationSchema = z.enum(
  managedConnectionClientRegistrationValues,
);

/**
 * How Scarn identifies itself to the authorization server: a client ID
 * metadata document, dynamic client registration, a public client the user
 * supplied (with its one fixed loopback redirect), or a confidential client
 * Scarn's operator set for the connector (a client ID and secret).
 */
export type ManagedConnectionClientRegistration = z.infer<
  typeof managedConnectionClientRegistrationSchema
>;

type ManagedConnectionServerBase = {
  /** Absent on servers built before HTTP connections existed; means `mcp`. */
  kind?: "mcp";
  /** The normalized MCP URL. */
  resource: string;
  /** The authorization server's origin. */
  issuerOrigin: string;
  /** The discovery overrides the server needs, when it needs any. */
  discovery?: ManagedConnectionDiscovery;
  /**
   * The scopes every sign-in asks for. When absent, a sign-in asks for what
   * the server's metadata advertises.
   */
  scopes?: readonly string[];
};

/**
 * The MCP server a connection talks to, fixed when the connection is created.
 * A preset only fills it in; the connection row is the source of truth after.
 * A `supplied` server carries the user's client ID and the exact loopback
 * redirect it is registered with; it is only ever signed in to from the CLI.
 * A `confidential` server names the connector whose operator-set client it
 * signs in with (the connection's preset).
 */
export type ManagedMcpConnectionServer =
  | (ManagedConnectionServerBase & { clientRegistration: "cimd" | "dcr" })
  | (ManagedConnectionServerBase & {
      clientRegistration: "supplied";
      suppliedClientId: string;
      suppliedRedirectUri: string;
    })
  | (ManagedConnectionServerBase & {
      clientRegistration: "confidential";
      confidentialConnector: string;
    });

/**
 * A plain HTTP API the relay serves as MCP (ADR 0040). `resource` is the
 * definition's `baseUrl`. It signs in with an API key only, so it has no
 * authorization server or client registration.
 */
export type ManagedHttpConnectionServer = {
  kind: "http";
  resource: string;
  definition: HttpConnectionDefinition;
};

/** What a connection talks to: an MCP server, or an HTTP API served as MCP. */
export type ManagedConnectionServer =
  | ManagedMcpConnectionServer
  | ManagedHttpConnectionServer;

export const isHttpConnectionServer = (
  server: ManagedConnectionServer,
): server is ManagedHttpConnectionServer => server.kind === "http";

/**
 * `server` as an MCP server, for paths only MCP connections reach (OAuth
 * sign-in, refresh, MCP discovery). HTTP connections sign in with a key only.
 */
export const mcpConnectionServerOf = (
  server: ManagedConnectionServer,
): ManagedMcpConnectionServer => {
  if (isHttpConnectionServer(server)) {
    throw new InvariantViolationError(
      `${server.resource} is an HTTP connection; it has no OAuth sign-in`,
    );
  }
  return server;
};

/** A server signed in to with a client the user supplied. */
export type SuppliedManagedConnectionServer = Extract<
  ManagedMcpConnectionServer,
  { clientRegistration: "supplied" }
>;

/**
 * The choice a connection made for each of its connector's options (option
 * name → choice), such as `{ site: "us5.datadoghq.com" }`. Empty for a
 * connection whose connector has no options, a custom connection, and every
 * row written before options existed.
 */
export type ManagedConnectionOptionChoices = Readonly<Record<string, string>>;

/** What a new connection is created with: its server plus how it is named and shown. */
export type ManagedConnectionDefinition<
  Server extends ManagedConnectionServer = ManagedConnectionServer,
> = {
  /** What `auth: { connection }` refers to; unique per project. */
  name: string;
  label: string;
  /** The preset key (the connector id) the connection was created from, if any. */
  preset: string | null;
  /** The option choices its server was resolved from; none when absent. */
  optionChoices?: ManagedConnectionOptionChoices;
  server: Server;
};
