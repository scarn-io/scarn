/**
 * The connector catalog (ADR 0035): every service Scarn knows, keyed by
 * connector id, plus each connector under a short name (`datadog`) for a step
 * to mount under `connectors`. Each carries its pulled tool catalog.
 */
import { airtableConnector } from "./catalog/airtable";
import { atlassianConnector } from "./catalog/atlassian";
import { cloudflareObservabilityConnector } from "./catalog/cloudflare-observability";
import { datadogConnector } from "./catalog/datadog";
import { discordConnector } from "./catalog/discord";
import { githubAppConnector } from "./catalog/github-app";
import { githubMcpConnector } from "./catalog/github-mcp";
import { gitlabConnector } from "./catalog/gitlab";
import { googleDocsConnector } from "./catalog/google-docs";
import { googleSheetsConnector } from "./catalog/google-sheets";
import { googleSlidesConnector } from "./catalog/google-slides";
import { grafanaConnector } from "./catalog/grafana";
import { healthchecksConnector } from "./catalog/healthchecks";
import { linearConnector } from "./catalog/linear";
import { neonConnector } from "./catalog/neon";
import { netlifyConnector } from "./catalog/netlify";
import { notionConnector } from "./catalog/notion";
import { pagerdutyConnector } from "./catalog/pagerduty";
import { playwrightConnector } from "./catalog/playwright";
import { posthogConnector } from "./catalog/posthog";
import { sentryConnector } from "./catalog/sentry";
import { slackConnector } from "./catalog/slack";
import { stripeConnector } from "./catalog/stripe";
import { supabaseConnector } from "./catalog/supabase";
import { vercelConnector } from "./catalog/vercel";
import {
  currentCatalogConnectorId,
  type CatalogConnectorIdName,
} from "./catalog-ids";
import { markBuiltInConnector } from "./connector-handle";
import type { Connector } from "./define-connector";

export {
  airtableConnector,
  atlassianConnector,
  cloudflareObservabilityConnector,
  datadogConnector,
  discordConnector,
  githubAppConnector,
  githubMcpConnector,
  gitlabConnector,
  googleDocsConnector,
  googleSheetsConnector,
  googleSlidesConnector,
  grafanaConnector,
  healthchecksConnector,
  linearConnector,
  neonConnector,
  netlifyConnector,
  notionConnector,
  pagerdutyConnector,
  playwrightConnector,
  posthogConnector,
  sentryConnector,
  slackConnector,
  stripeConnector,
  supabaseConnector,
  vercelConnector,
};

/** Every catalog connector, by id. */
export const CONNECTORS = Object.freeze({
  airtable: airtableConnector,
  atlassian: atlassianConnector,
  "cloudflare-observability": cloudflareObservabilityConnector,
  datadog: datadogConnector,
  discord: discordConnector,
  "github-app": githubAppConnector,
  "github-mcp": githubMcpConnector,
  gitlab: gitlabConnector,
  "google-docs": googleDocsConnector,
  "google-sheets": googleSheetsConnector,
  "google-slides": googleSlidesConnector,
  grafana: grafanaConnector,
  healthchecks: healthchecksConnector,
  linear: linearConnector,
  neon: neonConnector,
  netlify: netlifyConnector,
  notion: notionConnector,
  pagerduty: pagerdutyConnector,
  playwright: playwrightConnector,
  posthog: posthogConnector,
  sentry: sentryConnector,
  slack: slackConnector,
  stripe: stripeConnector,
  supabase: supabaseConnector,
  vercel: vercelConnector,
} satisfies Record<CatalogConnectorIdName, Connector>);

for (const connector of Object.values(CONNECTORS)) {
  markBuiltInConnector(connector);
}

export type CatalogConnectorId = keyof typeof CONNECTORS;

export function isCatalogConnectorId(id: string): id is CatalogConnectorId {
  return Object.hasOwn(CONNECTORS, id);
}

/** The catalog connector `id` (or a legacy id it had), or `undefined`. */
export function connectorById(id: string): Connector | undefined {
  const current = currentCatalogConnectorId(id);
  return current === null ? undefined : CONNECTORS[current];
}

/** Every catalog connector, in id order. */
export function listConnectors(): Connector[] {
  return Object.values(CONNECTORS);
}

export const airtable = airtableConnector; // gitleaks:allow (identifier, not a key)
export const atlassian = atlassianConnector;
export const cloudflareObservability = cloudflareObservabilityConnector;
export const datadog = datadogConnector;
export const discord = discordConnector;
export const githubApp = githubAppConnector;
export const githubMcp = githubMcpConnector;
/** @deprecated Use githubMcp */
export const github = githubMcpConnector;
export const gitlab = gitlabConnector;
export const googleDocs = googleDocsConnector;
export const googleSheets = googleSheetsConnector;
export const googleSlides = googleSlidesConnector;
export const grafana = grafanaConnector;
export const healthchecks = healthchecksConnector;
export const linear = linearConnector;
export const neon = neonConnector;
export const netlify = netlifyConnector;
export const notion = notionConnector;
export const pagerduty = pagerdutyConnector;
export const playwright = playwrightConnector;
export const posthog = posthogConnector;
export const sentry = sentryConnector;
export const slack = slackConnector;
export const stripe = stripeConnector;
export const supabase = supabaseConnector;
export const vercel = vercelConnector;

/** The catalog connector whose `apiHosts` lists `host` (case-insensitive), or `undefined`. */
export function connectorForApiHost(host: string): Connector | undefined {
  const wanted = host.toLowerCase().replace(/\.$/u, "");
  return listConnectors().find((connector) =>
    connector.apiHosts?.some((apiHost) => apiHost.toLowerCase() === wanted),
  );
}

/**
 * How a step reaches the project connection `name` (at `url`) with its
 * credentials: the catalog connector of that id, or else a `defineConnector`
 * with that id and `auth`. One sentence, for error and warning messages.
 */
export function connectionAuthHint(name: string, url: string): string {
  if (!isCatalogConnectorId(name)) {
    return `Add defineConnector({ id: "${name}", backend: Mcp.remote("${url}"), auth: { … } }) to the step's connectors instead.`;
  }
  const handle = name.replace(/-(\w)/gu, (_, letter: string) =>
    letter.toUpperCase(),
  );
  return `Add the catalog connector ${handle} (from "@scarn/sdk/connectors") to the step's connectors instead.`;
}
