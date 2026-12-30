/**
 * The catalog's connector ids, with no imports, for code that must name a
 * catalog connector without loading the catalog's handles and tool lists.
 * `CONNECTORS` is checked against this list, so the two can't drift. It's a
 * copy of shared-core's `src/connections/catalog-connector-ids.ts` (the SDK
 * can't import shared-core);
 * `packages/shared-core/tests/connections/sdk-copies.test.ts` checks the two
 * match.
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
 * Ids catalog connectors had before a rename, mapped to their current ids,
 * so step summaries and configs pushed before the rename still resolve. A
 * project connector can't take one either.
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
