#!/usr/bin/env bun
/**
 * Regenerates the connector catalog's tool catalogs in
 * `src/connectors/tools/` with the `scarn mcp pull` codegen.
 *
 * `bun script/generate-connector-tools.ts` rewrites every `<id>.tools.ts`
 * from its `<id>.lock.json`; a connector without a lock gets an empty
 * catalog marked "not pulled yet".
 *
 * `bun script/generate-connector-tools.ts <id> <tools.json>` first writes
 * `<id>.lock.json` from a server's raw `tools/list` result (its `tools`
 * array), then regenerates.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMcpToolLock,
  generateMcpToolCatalogSource,
  mcpToolCatalogFileName,
  mcpToolLockFileName,
  mcpToolLockHash,
  parseMcpToolLock,
  serializeMcpToolLock,
  type ListedMcpToolInput,
} from "../src/mcp-tools/codegen";

const TOOLS_DIR = fileURLToPath(
  new URL("../src/connectors/tools/", import.meta.url),
);

/** Every catalog connector with an MCP server. */
const CONNECTOR_SERVERS = [
  "atlassian",
  "cloudflare-observability",
  "datadog",
  "github",
  "google-docs",
  "google-sheets",
  "google-slides",
  "linear",
  "neon",
  "netlify",
  "notion",
  "playwright",
  "posthog",
  "sentry",
  "slack",
  "stripe",
];

const NOT_PULLED_MARKER = (server: string) =>
  `// NOT PULLED YET: ${server}'s server needs a sign-in to list its tools, so this catalog is empty. Pull it with \`bun script/generate-connector-tools.ts ${server} <tools.json>\`.`;

const [server, toolsJsonPath] = process.argv.slice(2);
if (server !== undefined) {
  if (toolsJsonPath === undefined || !CONNECTOR_SERVERS.includes(server)) {
    throw new Error(
      "usage: bun script/generate-connector-tools.ts [<connector-id> <tools.json>]",
    );
  }
  const tools = JSON.parse(
    readFileSync(resolve(toolsJsonPath), "utf8"),
  ) as ListedMcpToolInput[];
  const lockPath = resolve(TOOLS_DIR, mcpToolLockFileName(server));
  const existing = existsSync(lockPath)
    ? parseMcpToolLock(readFileSync(lockPath, "utf8"))
    : null;
  if (existing?.hash !== mcpToolLockHash(server, tools)) {
    const lock = buildMcpToolLock({ server, listedAt: new Date(), tools });
    writeFileSync(lockPath, serializeMcpToolLock(lock));
  }
}

for (const id of CONNECTOR_SERVERS) {
  const lockPath = resolve(TOOLS_DIR, mcpToolLockFileName(id));
  const pulled = existsSync(lockPath);
  const lock = pulled
    ? parseMcpToolLock(readFileSync(lockPath, "utf8"))
    : buildMcpToolLock({ server: id, listedAt: new Date(0), tools: [] });
  const generated = generateMcpToolCatalogSource(lock, {
    importFrom: "../../definitions/steps",
  });
  for (const warning of generated.warnings) console.warn(`${id}: ${warning}`);
  const source = [
    ...(pulled ? [] : [NOT_PULLED_MARKER(id)]),
    "/* eslint-disable -- generated */",
    generated.source,
  ].join("\n");
  writeFileSync(resolve(TOOLS_DIR, mcpToolCatalogFileName(id)), source);
}
