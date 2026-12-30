import { normalizeMcpResourceUrl } from "@scarn/shared-core/connections";
import type { ManagedConnectionDiscovery } from "../contracts/managed-connection-discovery";
import type {
  ManagedConnectionClientRegistration,
  ManagedConnectionDefinition,
  ManagedMcpConnectionServer,
} from "../domain/managed-connection-server";
import type { ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import type { ManagedGrantIdentity } from "./managed-grant-crypto";

/**
 * A known MCP service a connection can be created from, resolved for one
 * choice of each of its connector's options. It fills in the connection's
 * server and carries the server-only behaviour that service needs; the
 * connection row stays the source of truth after creation.
 */
export type ManagedConnectionPreset = {
  label: string;
  /** The MCP URL; normalized when a connection is created from it. */
  resource: string;
  issuerOrigin: string;
  /**
   * Presets never supply a client (decision 6). `confidential` signs in with
   * the client Scarn's operator set for the preset's connector.
   */
  clientRegistration: Exclude<ManagedConnectionClientRegistration, "supplied">;
  /**
   * The key a `confidential` preset's client is stored and configured under,
   * shared by the provider's connectors (`github` for `github-mcp`). When
   * absent, the preset's connector id.
   */
  confidentialClient?: string;
  /**
   * The scopes every sign-in asks for, copied onto the connection. When
   * absent, a sign-in asks for what the server's metadata advertises.
   */
  scopes?: readonly string[];
  /** Where people remove Scarn's access on the provider's side. */
  removalUrl?: string;
  /** Reads who signed in from the raw token response; null when the identity fields are malformed. */
  // eslint-disable-next-line local/no-unknown-parameter-type -- parses the raw token response
  parseIdentity?: (tokenJson: unknown) => ManagedGrantIdentity | null;
  /** Whether the callback must carry `iss` when the server advertises support for it. */
  requireIssParameter: boolean;
  /** Whether connecting again revokes the grant it replaces. */
  revokeReplacedGrants: boolean;
  /**
   * How a confidential client authenticates at the token endpoint. When
   * absent, `client_secret_basic` if the server advertises it, else
   * `client_secret_post`.
   */
  tokenEndpointAuthMethod?: ManagedOAuthClientAuthMethod;
  /**
   * Discovery overrides the server needs (decision 8), copied onto the
   * connection's server when it is created.
   */
  discovery?: ManagedConnectionDiscovery;
  /**
   * Extra authorization request parameters (decision 11). They can't name a
   * parameter the flow sets itself.
   */
  authorizationParams?: Readonly<Record<string, string>>;
};

/** The token endpoint auth methods a confidential client can use (RFC 6749 §2.3.1). */
export type ManagedOAuthClientAuthMethod =
  "client_secret_basic" | "client_secret_post";

/**
 * A preset key resolved for some option choices: the preset and every
 * option's choice (defaults filled in), or why OAuth can't be started:
 * - `unknown`: no preset has this key.
 * - `invalid_choice`: a choice names an option or choice the connector
 *   doesn't list.
 * - `unavailable`: the connector doesn't offer OAuth yet, the preset holds
 *   it back, or it has no verified issuer for the choice. A confidential
 *   preset whose client the operator hasn't set still resolves; see
 *   `ManagedConfidentialClients`.
 */
export type ManagedConnectionPresetResolution =
  | {
      status: "ok";
      preset: ManagedConnectionPreset;
      optionChoices: ManagedConnectionOptionChoices;
    }
  | { status: "unknown" }
  | { status: "invalid_choice"; message: string }
  | { status: "unavailable"; message: string };

/** The core preset catalog, as the application layer reads it. */
export interface ManagedConnectionPresets {
  /** Preset `key` resolved for `optionChoices` (defaults for the rest). */
  resolve(
    key: string,
    optionChoices?: ManagedConnectionOptionChoices,
  ): ManagedConnectionPresetResolution;
  /** The preset when {@link resolve} succeeds, else null. */
  get(
    key: string,
    optionChoices?: ManagedConnectionOptionChoices,
  ): ManagedConnectionPreset | null;
  /** Every preset OAuth can be started from at its default choices, in catalog order. */
  list(): { key: string; preset: ManagedConnectionPreset }[];
}

/** The key preset `key`'s confidential client is stored under. */
export const confidentialClientKey = (
  key: string,
  preset: Pick<ManagedConnectionPreset, "confidentialClient">,
): string => preset.confidentialClient ?? key;

/** A new connection's definition from preset `key`, named `name`. */
export function managedConnectionDefinitionOf(
  key: string,
  preset: ManagedConnectionPreset,
  name: string,
  optionChoices: ManagedConnectionOptionChoices = {},
): ManagedConnectionDefinition<ManagedMcpConnectionServer> {
  const resource = normalizeMcpResourceUrl(preset.resource);
  if (resource === null) {
    throw new Error(`Preset ${key} has an invalid MCP resource URL`);
  }
  return {
    name,
    label: preset.label,
    preset: key,
    ...(Object.keys(optionChoices).length === 0
      ? {}
      : { optionChoices: { ...optionChoices } }),
    server: {
      resource,
      issuerOrigin: preset.issuerOrigin,
      ...(preset.clientRegistration === "confidential"
        ? {
            clientRegistration: "confidential",
            confidentialConnector: confidentialClientKey(key, preset),
          }
        : { clientRegistration: preset.clientRegistration }),
      ...(preset.scopes === undefined ? {} : { scopes: [...preset.scopes] }),
      ...(preset.discovery === undefined
        ? {}
        : { discovery: structuredClone(preset.discovery) }),
    },
  };
}
