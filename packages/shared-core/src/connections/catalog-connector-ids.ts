/**
 * The connector catalog's ids. The step summary route reports which catalog
 * connector each of a step's MCP servers is (`connectors[].id`), and the
 * custom setup renderer names a catalog connector's server by it. The SDK's
 * `CONNECTORS` catalog keeps a copy of this list
 * (`@scarn/sdk/connectors`' `CATALOG_CONNECTOR_IDS`);
 * `tests/connections/sdk-copies.test.ts` checks the two match.
 */
export const CATALOG_CONNECTOR_IDS = [
  "airtable",
  "atlassian",
  "cloudflare-observability",
  "datadog",
  "discord",
  "github-app",
  "github-mcp",
  "gitlab",
  "google-docs",
  "google-sheets",
  "google-slides",
  "grafana",
  "healthchecks",
  "linear",
  "neon",
  "netlify",
  "notion",
  "pagerduty",
  "playwright",
  "posthog",
  "sentry",
  "slack",
  "stripe",
  "supabase",
  "vercel",
] as const;

export type CatalogConnectorIdName = (typeof CATALOG_CONNECTOR_IDS)[number];

const CATALOG_CONNECTOR_ID_SET: ReadonlySet<string> = new Set(
  CATALOG_CONNECTOR_IDS,
);

export function isCatalogConnectorIdName(
  id: string,
): id is CatalogConnectorIdName {
  return CATALOG_CONNECTOR_ID_SET.has(id);
}

/**
 * Ids catalog connectors had before a rename, mapped to their current ids. A
 * copy of the SDK's `LEGACY_CONNECTOR_IDS`, checked by the same test.
 */
export const LEGACY_CONNECTOR_IDS: Readonly<
  Record<string, CatalogConnectorIdName>
> = Object.freeze({ github: "github-mcp" });

/** The catalog connector id `id` names, through a legacy id it had, or null. */
export function currentCatalogConnectorId(
  id: string,
): CatalogConnectorIdName | null {
  if (isCatalogConnectorIdName(id)) return id;
  return Object.hasOwn(LEGACY_CONNECTOR_IDS, id)
    ? (LEGACY_CONNECTOR_IDS[id] ?? null)
    : null;
}
