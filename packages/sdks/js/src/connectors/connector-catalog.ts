/**
 * The connector catalog (ADR 0035): every service Scarn knows, keyed by
 * connector id, plus the ready-made MCP handle of each connector that has an
 * MCP server. The handles carry their pulled tool catalog and, when the
 * connector signs in, `auth: { connection: id }`.
 */
import { airtableConnector } from "./catalog/airtable";
import { atlassianConnector } from "./catalog/atlassian";
import { cloudflareObservabilityConnector } from "./catalog/cloudflare-observability";
import { datadogConnector } from "./catalog/datadog";
import { discordConnector } from "./catalog/discord";
import { githubConnector } from "./catalog/github";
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
import type { CatalogConnectorIdName } from "./catalog-ids";
import type { Connector } from "./define-connector";

export {
  airtableConnector,
  atlassianConnector,
  cloudflareObservabilityConnector,
  datadogConnector,
  discordConnector,
  githubConnector,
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
  github: githubConnector,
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

export type CatalogConnectorId = keyof typeof CONNECTORS;

export function isCatalogConnectorId(id: string): id is CatalogConnectorId {
  return Object.hasOwn(CONNECTORS, id);
}

/** The catalog connector `id`, or `undefined`. */
export function connectorById(id: string): Connector | undefined {
  return isCatalogConnectorId(id) ? CONNECTORS[id] : undefined;
}

/** Every catalog connector, in id order. */
export function listConnectors(): Connector[] {
  return Object.values(CONNECTORS);
}

export const airtable = airtableConnector.mcp;
export const atlassian = atlassianConnector.mcp;
export const cloudflareObservability = cloudflareObservabilityConnector.mcp;
export const datadog = datadogConnector.mcp;
export const discord = discordConnector.mcp;
export const github = githubConnector.mcp;
export const gitlab = gitlabConnector.mcp;
export const googleDocs = googleDocsConnector.mcp;
export const googleSheets = googleSheetsConnector.mcp;
export const googleSlides = googleSlidesConnector.mcp;
export const grafana = grafanaConnector.mcp;
export const healthchecks = healthchecksConnector.mcp;
export const linear = linearConnector.mcp;
export const neon = neonConnector.mcp;
export const netlify = netlifyConnector.mcp;
export const notion = notionConnector.mcp;
export const pagerduty = pagerdutyConnector.mcp;
export const playwright = playwrightConnector.mcp;
export const posthog = posthogConnector.mcp;
export const sentry = sentryConnector.mcp;
export const slack = slackConnector.mcp;
export const stripe = stripeConnector.mcp;
export const supabase = supabaseConnector.mcp;
export const vercel = vercelConnector.mcp;

/** The catalog connector whose `apiHosts` lists `host` (case-insensitive), or `undefined`. */
export function connectorForApiHost(host: string): Connector | undefined {
  const wanted = host.toLowerCase().replace(/\.$/u, "");
  return listConnectors().find((connector) =>
    connector.apiHosts?.some((apiHost) => apiHost.toLowerCase() === wanted),
  );
}
