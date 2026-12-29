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
  "github",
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
