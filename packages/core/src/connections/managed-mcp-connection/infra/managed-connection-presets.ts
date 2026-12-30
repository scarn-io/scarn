import {
  connectorById,
  connectorSignInMethods,
  defaultConnectorChoices,
  resolveConnectorUrl,
  type CatalogConnectorId,
} from "@scarn/sdk/connectors";
import {
  managedConnectionDefinitionOf,
  type ManagedConnectionPreset,
  type ManagedConnectionPresetResolution,
  type ManagedConnectionPresets,
} from "../application/managed-connection-preset";
import type {
  ManagedConnectionDefinition,
  ManagedMcpConnectionServer,
} from "../domain/managed-connection-server";
import type { ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import { parseGoogleIdentity } from "./google-identity";
import { parseNotionIdentity } from "./notion-identity";

/**
 * The authorization server's origin: one for the connector, or one per
 * choice of the option that changes the server (decision 6). A choice whose
 * issuer hasn't been verified against the live server goes in `unverified`
 * instead, and OAuth can't be started for it.
 */
export type ManagedConnectionPresetIssuer =
  | { origin: string }
  | {
      option: string;
      origins: Readonly<Partial<Record<string, string>>>;
      unverified: readonly string[];
    };

/**
 * The server-only half of a connector (decision 6): its issuer, how Scarn
 * registers a client, and the behaviour its server needs. Label and MCP URL
 * come from the connector in `@scarn/sdk/connectors`. A `confidential`
 * preset signs in with the client Scarn's operator set for the connector
 * (plan decision 12); OAuth can't be started until the operator sets it.
 * `unavailable` holds OAuth back with a reason even when everything else is
 * in place.
 */
export type ManagedConnectionPresetEntry = Omit<
  ManagedConnectionPreset,
  "label" | "resource" | "issuerOrigin"
> & {
  issuer: ManagedConnectionPresetIssuer;
  unavailable?: string;
};

/**
 * Google's hosted Workspace MCP servers (`https://<product>mcp.googleapis.com/mcp/v1self`)
 * name `https://accounts.google.com/` as their authorization server. Its
 * metadata puts the token and revocation endpoints on
 * `https://oauth2.googleapis.com`, advertises `iss`, S256,
 * `client_secret_basic` and `client_secret_post`, and offers no
 * registration (checked 2026-12-25/26). The operator registers a Google
 * OAuth client; `openid email` put an `id_token` in the token response for
 * the identity, and `access_type=offline` with `prompt=consent` make Google
 * issue a refresh token on every sign-in. Each product asks only for its own
 * scope, never Drive.
 */
const googleWorkspacePreset = (
  scope: string,
): ManagedConnectionPresetEntry => ({
  issuer: { origin: "https://accounts.google.com" },
  clientRegistration: "confidential",
  scopes: ["openid", "email", `https://www.googleapis.com/auth/${scope}`],
  discovery: { endpointOrigins: ["https://oauth2.googleapis.com"] },
  authorizationParams: { access_type: "offline", prompt: "consent" },
  parseIdentity: parseGoogleIdentity,
  removalUrl: "https://myaccount.google.com/connections",
  requireIssParameter: true,
  revokeReplacedGrants: true,
});

/**
 * Every catalog connector that signs in with OAuth, keyed by connector id.
 * Connectors without an `oauth` method (Playwright, which runs locally) have
 * no preset.
 */
export const MANAGED_CONNECTION_PRESETS = {
  notion: {
    issuer: { origin: "https://mcp.notion.com" },
    clientRegistration: "cimd",
    removalUrl: "https://www.notion.so/profile/integrations",
    parseIdentity: parseNotionIdentity,
    requireIssParameter: true,
    revokeReplacedGrants: false,
  },
  "cloudflare-observability": {
    issuer: { origin: "https://observability.mcp.cloudflare.com" },
    clientRegistration: "dcr",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  linear: {
    issuer: { origin: "https://mcp.linear.app" },
    clientRegistration: "cimd",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  sentry: {
    issuer: { origin: "https://mcp.sentry.dev" },
    clientRegistration: "cimd",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  neon: {
    issuer: { origin: "https://mcp.neon.tech" },
    clientRegistration: "cimd",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  posthog: {
    issuer: { origin: "https://oauth.posthog.com" },
    clientRegistration: "cimd",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  stripe: {
    issuer: { origin: "https://access.stripe.com" },
    clientRegistration: "dcr",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  netlify: {
    issuer: { origin: "https://netlify-mcp.netlify.app" },
    clientRegistration: "dcr",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  atlassian: {
    issuer: { origin: "https://auth.atlassian.com" },
    clientRegistration: "cimd",
    scopes: [
      "read:me",
      "read:account",
      "offline_access",
      "read:jira:agent-interface",
      "search:jira:agent-interface",
    ],
    removalUrl: "https://id.atlassian.com/manage-profile/apps",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  /**
   * Each site's issuer is `https://mcp.<site>/v1/mcp`, as its
   * protected-resource and authorization-server metadata name it (checked
   * 2026-12-15).
   */
  datadog: {
    issuer: {
      option: "site",
      origins: {
        "datadoghq.com": "https://mcp.datadoghq.com",
        "us3.datadoghq.com": "https://mcp.us3.datadoghq.com",
        "us5.datadoghq.com": "https://mcp.us5.datadoghq.com",
        "datadoghq.eu": "https://mcp.datadoghq.eu",
        "ap1.datadoghq.com": "https://mcp.ap1.datadoghq.com",
        "ap2.datadoghq.com": "https://mcp.ap2.datadoghq.com",
        "uk1.datadoghq.com": "https://mcp.uk1.datadoghq.com",
      },
      unverified: [],
    },
    clientRegistration: "dcr",
    unavailable:
      "Datadog sign-in isn't available yet: Datadog may need Scarn's redirect URL allow-listed in each org, or a partner registration",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  /**
   * GitHub's MCP server names `https://github.com/login/oauth` as its
   * authorization server, which advertises `iss`, S256 and refresh tokens
   * but no registration, revocation or token auth methods (checked
   * 2026-12-15). The operator's client must be a GitHub App with expiring
   * user tokens, so grants carry an expiry and a refresh token; GitHub takes
   * the secret in the form body. The client is keyed `github`, the key it
   * had before the connector was renamed, and is shared with GitHub sign-in.
   */
  "github-mcp": {
    issuer: { origin: "https://github.com" },
    clientRegistration: "confidential",
    confidentialClient: "github",
    tokenEndpointAuthMethod: "client_secret_post",
    requireIssParameter: true,
    revokeReplacedGrants: false,
  },
  slack: {
    issuer: { origin: "https://mcp.slack.com" },
    clientRegistration: "confidential",
    unavailable:
      "Slack sign-in isn't available yet: it still needs testing in a real Slack workspace",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  "google-docs": googleWorkspacePreset("documents"),
  "google-sheets": googleWorkspacePreset("spreadsheets"),
  "google-slides": googleWorkspacePreset("presentations"),
  /**
   * gitlab.com advertises registration but only `client_secret_basic` and
   * `client_secret_post` at its token endpoint, no `none`, and no `iss`
   * (checked 2026-12-27). The operator's client is a gitlab.com OAuth
   * application with the `mcp` scope.
   */
  gitlab: {
    issuer: { origin: "https://gitlab.com" },
    clientRegistration: "confidential",
    scopes: ["mcp"],
    removalUrl: "https://gitlab.com/-/user_settings/applications",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  /**
   * Vercel's metadata names `https://mcp.vercel.com/` as the resource and
   * puts the token, revocation and registration endpoints on
   * `https://api.vercel.com` (checked 2026-12-27). Discovery refuses a
   * registration endpoint off the issuer's origin, even for a client ID
   * metadata document, so sign-in is held back until that check allows it.
   */
  vercel: {
    issuer: { origin: "https://vercel.com" },
    clientRegistration: "cimd",
    unavailable:
      "Vercel sign-in isn't available yet: its registration endpoint is on a different origin from its issuer",
    discovery: {
      advertisedResource: "https://mcp.vercel.com/",
      endpointOrigins: ["https://api.vercel.com"],
    },
    requireIssParameter: true,
    revokeReplacedGrants: false,
  },
  /**
   * Supabase's authorization server takes only client secrets at its token
   * endpoint (checked 2026-12-27). The operator's client is a Supabase
   * OAuth app with scoped access on; asking for read scopes only keeps the
   * connection read-only, since a connector URL can't carry `?read_only=true`.
   */
  supabase: {
    issuer: { origin: "https://api.supabase.com" },
    clientRegistration: "confidential",
    scopes: [
      "organizations:read",
      "projects:read",
      "database:read",
      "analytics:read",
      "edge_functions:read",
      "environment:read",
      "storage:read",
    ],
    requireIssParameter: true,
    revokeReplacedGrants: false,
  },
  /** Grafana's issuer is `https://mcp.grafana.com/mcp`, the only one on its origin (checked 2026-12-27). */
  grafana: {
    issuer: { origin: "https://mcp.grafana.com" },
    clientRegistration: "cimd",
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
  /**
   * Both regions name `https://app.pagerduty.com/global/oauth/anonymous` as
   * their issuer (checked 2026-12-27). PagerDuty has no registration and
   * accepts client ID metadata documents only from clients it lists, so the
   * operator's client is a PagerDuty Scoped OAuth app granted these scopes.
   */
  pagerduty: {
    issuer: {
      option: "region",
      origins: {
        "pagerduty.com": "https://app.pagerduty.com",
        "eu.pagerduty.com": "https://app.pagerduty.com",
      },
      unverified: [],
    },
    clientRegistration: "confidential",
    scopes: [
      "openid",
      "incidents.read",
      "incidents.write",
      "services.read",
      "schedules.read",
      "oncalls.read",
      "escalation_policies.read",
      "teams.read",
      "users.read",
      "change_events.read",
      "status_pages.read",
    ],
    requireIssParameter: true,
    revokeReplacedGrants: false,
  },
  /**
   * Airtable's metadata names `https://mcp.airtable.com` as the resource
   * but lists no `grant_types_supported`, which discovery requires (checked
   * 2026-12-27).
   */
  airtable: {
    issuer: { origin: "https://airtable.com" },
    clientRegistration: "dcr",
    unavailable:
      "Airtable sign-in isn't available yet: its authorization server metadata lists no supported grant types",
    discovery: { advertisedResource: "https://mcp.airtable.com" },
    requireIssParameter: false,
    revokeReplacedGrants: false,
  },
} satisfies Partial<Record<CatalogConnectorId, ManagedConnectionPresetEntry>>;

export type ManagedConnectionPresetKey =
  keyof typeof MANAGED_CONNECTION_PRESETS;

export const isManagedConnectionPresetKey = (
  key: string,
): key is ManagedConnectionPresetKey =>
  Object.hasOwn(MANAGED_CONNECTION_PRESETS, key);

/** `key`, or the current id of the catalog connector that once had id `key`. */
export const currentPresetKey = (key: string): string =>
  connectorById(key)?.id ?? key;

const entryFor = (key: string): ManagedConnectionPresetEntry | null =>
  isManagedConnectionPresetKey(key) ? MANAGED_CONNECTION_PRESETS[key] : null;

/**
 * The key preset `key`'s confidential client is stored under: the entry's
 * `confidentialClient`, else its connector id. A legacy key (`github`)
 * resolves through the connector it now names.
 */
export const confidentialClientKeyOf = (key: string): string => {
  const current = currentPresetKey(key);
  return entryFor(current)?.confidentialClient ?? current;
};

/** The issuer origin `entry` names for `choices`, or null when it has none verified. */
export const presetIssuerOrigin = (
  entry: Pick<ManagedConnectionPresetEntry, "issuer">,
  choices: ManagedConnectionOptionChoices,
): string | null => {
  if ("origin" in entry.issuer) return entry.issuer.origin;
  const choice = choices[entry.issuer.option];
  return choice === undefined ? null : (entry.issuer.origins[choice] ?? null);
};

type ServerResolution =
  | {
      status: "ok";
      entry: ManagedConnectionPresetEntry;
      preset: ManagedConnectionPreset | null;
      optionChoices: ManagedConnectionOptionChoices;
      oauthOffered: boolean;
    }
  | Exclude<ManagedConnectionPresetResolution, { status: "ok" }>;

function resolveServer(
  key: string,
  choices: ManagedConnectionOptionChoices,
): ServerResolution {
  const entry = entryFor(key);
  const connector = connectorById(key);
  if (entry === null || connector === undefined) return { status: "unknown" };
  let resource: string | undefined;
  try {
    resource = resolveConnectorUrl(connector, choices);
  } catch (error) {
    return { status: "invalid_choice", message: (error as Error).message };
  }
  if (resource === undefined) {
    throw new Error(`Preset ${key}'s connector has no remote server`);
  }
  const optionChoices = { ...defaultConnectorChoices(connector), ...choices };
  const oauthOffered = connectorSignInMethods(connector).some(
    ([, method]) => method.type === "oauth",
  );
  const issuerOrigin = presetIssuerOrigin(entry, optionChoices);
  if (issuerOrigin === null) {
    return { status: "ok", entry, preset: null, optionChoices, oauthOffered };
  }
  return {
    status: "ok",
    entry,
    optionChoices,
    oauthOffered,
    preset: {
      label: connector.label,
      resource,
      issuerOrigin,
      clientRegistration: entry.clientRegistration,
      ...(entry.confidentialClient === undefined
        ? {}
        : { confidentialClient: entry.confidentialClient }),
      ...(entry.scopes === undefined ? {} : { scopes: entry.scopes }),
      ...(entry.removalUrl === undefined
        ? {}
        : { removalUrl: entry.removalUrl }),
      ...(entry.parseIdentity === undefined
        ? {}
        : { parseIdentity: entry.parseIdentity }),
      requireIssParameter: entry.requireIssParameter,
      revokeReplacedGrants: entry.revokeReplacedGrants,
      ...(entry.tokenEndpointAuthMethod === undefined
        ? {}
        : { tokenEndpointAuthMethod: entry.tokenEndpointAuthMethod }),
      ...(entry.discovery === undefined ? {} : { discovery: entry.discovery }),
      ...(entry.authorizationParams === undefined
        ? {}
        : { authorizationParams: entry.authorizationParams }),
    },
  };
}

/**
 * Preset `key` resolved for `choices`: its label and MCP URL from the
 * connector, its issuer for the choice. OAuth can't be started (it's
 * `unavailable`) when the connector doesn't offer `oauth`, the preset holds
 * it back, or the choice has no verified issuer. A confidential preset
 * resolves even when the operator hasn't set its client; callers check
 * that separately (it needs the database).
 */
export function resolveManagedConnectionPreset(
  key: string,
  choices: ManagedConnectionOptionChoices = {},
): ManagedConnectionPresetResolution {
  const resolved = resolveServer(key, choices);
  if (resolved.status !== "ok") return resolved;
  const label = connectorById(key)?.label ?? key;
  if (!resolved.oauthOffered) {
    return {
      status: "unavailable",
      message: `${label} doesn't offer OAuth sign-in yet`,
    };
  }
  if (resolved.entry.unavailable !== undefined) {
    return { status: "unavailable", message: resolved.entry.unavailable };
  }
  if (resolved.preset === null) {
    return {
      status: "unavailable",
      message: `${label} has no verified OAuth issuer for ${JSON.stringify(resolved.optionChoices)}`,
    };
  }
  return {
    status: "ok",
    preset: resolved.preset,
    optionChoices: resolved.optionChoices,
  };
}

/**
 * The server-side behaviour of preset `key` at `choices`, for a connection
 * that already exists: unlike {@link resolveManagedConnectionPreset} it
 * doesn't ask whether the connector still offers OAuth, and a key the
 * connector had before a rename (`github`) finds its current preset. Null
 * for an unknown key, a choice the connector doesn't list, or a choice with
 * no verified issuer.
 */
export function managedConnectionPresetFor(
  key: string,
  choices: ManagedConnectionOptionChoices = {},
): ManagedConnectionPreset | null {
  const resolved = resolveServer(currentPresetKey(key), choices);
  return resolved.status === "ok" ? resolved.preset : null;
}

/** {@link MANAGED_CONNECTION_PRESETS} behind the application layer's port. */
export const managedConnectionPresetCatalog: ManagedConnectionPresets = {
  resolve: resolveManagedConnectionPreset,
  get: managedConnectionPresetFor,
  list: () =>
    Object.keys(MANAGED_CONNECTION_PRESETS).flatMap((key) => {
      const resolved = resolveManagedConnectionPreset(key);
      return resolved.status === "ok" ? [{ key, preset: resolved.preset }] : [];
    }),
};

/** Preset `key` at `choices`; throws when OAuth can't be started from it. */
export function requireManagedConnectionPreset(
  key: ManagedConnectionPresetKey,
  choices: ManagedConnectionOptionChoices = {},
): ManagedConnectionPreset {
  const resolved = resolveManagedConnectionPreset(key, choices);
  if (resolved.status !== "ok") {
    throw new Error(`Preset ${key} can't be started: ${resolved.status}`);
  }
  return resolved.preset;
}

/** A new connection's definition from preset `key`, named `name` or else the key. */
export function managedConnectionDefinitionFromPreset(
  key: ManagedConnectionPresetKey,
  name: string = key,
  choices: ManagedConnectionOptionChoices = {},
): ManagedConnectionDefinition<ManagedMcpConnectionServer> {
  const resolved = resolveManagedConnectionPreset(key, choices);
  if (resolved.status !== "ok") {
    throw new Error(`Preset ${key} can't be started: ${resolved.status}`);
  }
  return managedConnectionDefinitionOf(
    key,
    resolved.preset,
    name,
    resolved.optionChoices,
  );
}
