#!/usr/bin/env bun
/**
 * Regenerates the SDK connector catalog's tool catalogs in
 * `packages/sdks/js/src/connectors/tools/` with the `scarn mcp pull` codegen.
 *
 * `bun packages/shared-core/script/generate-connector-tools.ts` rewrites every `<id>.tools.ts`
 * from its `<id>.lock.json`; a connector without a lock gets an empty
 * catalog marked "not pulled yet".
 *
 * `bun packages/shared-core/script/generate-connector-tools.ts <id> <tools.json>` first writes
 * `<id>.lock.json` from a server's raw `tools/list` result (its `tools`
 * array), then regenerates.
 *
 * An HTTP connector (plan decision 16) has no server to list: every run
 * writes its lock straight from the operations its
 * `packages/sdks/js/src/connectors/catalog/<id>.operations.ts` exports as `operations`, so
 * the lock changes exactly when an operation does. It has no drift to check.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { httpOperationsSchema } from "@scarn/sdk/connectors";
import {
  buildHttpOperationsLock,
  buildMcpToolLock,
  generateMcpToolCatalogSource,
  mcpToolCatalogFileName,
  mcpToolLockFileName,
  mcpToolLockHash,
  parseMcpToolLock,
  serializeMcpToolLock,
  type ListedMcpToolInput,
} from "../src/mcp-codegen/index";

const CONNECTORS_DIR = dirname(
  fileURLToPath(import.meta.resolve("@scarn/sdk/connectors")),
);
const TOOLS_DIR = resolve(CONNECTORS_DIR, "tools");

/** Every catalog connector with an MCP server. */
const CONNECTOR_SERVERS = [
  "airtable",
  "atlassian",
  "cloudflare-observability",
  "datadog",
  "github-mcp",
  "gitlab",
  "google-docs",
  "google-sheets",
  "google-slides",
  "grafana",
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
];

/** Every catalog connector with an `http` server, its tools built from its operations. */
const HTTP_CONNECTORS: string[] = ["discord", "github-app", "healthchecks"];

const NOT_PULLED_MARKER = (server: string) =>
  `// NOT PULLED YET: ${server}'s server needs a sign-in to list its tools, so this catalog is empty. Pull it with \`bun packages/shared-core/script/generate-connector-tools.ts ${server} <tools.json>\`.`;

/** `max-lines` in the root `eslint.config.mjs`. */
const ESLINT_MAX_LINES = 400;

/**
 * Whether a generated catalog would trip lint: an empty catalog leaves its
 * `mcpTool`/`z` imports unused, and a big one passes `max-lines`.
 */
function needsLintDisable(source: string): boolean {
  const code = source
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trimStart().startsWith("//"));
  const body = code.filter((line) => !line.startsWith("import "));
  const unusedImport = ["mcpTool(", "z."].some(
    (use) => !body.some((line) => line.includes(use)),
  );
  return unusedImport || code.length > ESLINT_MAX_LINES;
}

const [server, toolsJsonPath] = process.argv.slice(2);
if (server !== undefined) {
  if (HTTP_CONNECTORS.includes(server)) {
    throw new Error(
      `${server} is an HTTP connector: its lock is written from its operations; run the script with no arguments`,
    );
  }
  if (toolsJsonPath === undefined || !CONNECTOR_SERVERS.includes(server)) {
    throw new Error(
      "usage: bun packages/shared-core/script/generate-connector-tools.ts [<connector-id> <tools.json>]",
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

for (const id of HTTP_CONNECTORS) {
  const module = (await import(
    resolve(CONNECTORS_DIR, "catalog", `${id}.operations.ts`)
  )) as { operations: unknown };
  const operations = httpOperationsSchema.parse(module.operations);
  const lockPath = resolve(TOOLS_DIR, mcpToolLockFileName(id));
  const existing = existsSync(lockPath)
    ? parseMcpToolLock(readFileSync(lockPath, "utf8"))
    : null;
  const lock = buildHttpOperationsLock({
    server: id,
    listedAt: new Date(),
    operations,
  });
  if (existing?.hash !== lock.hash) {
    writeFileSync(lockPath, serializeMcpToolLock(lock));
  }
}

for (const id of [...CONNECTOR_SERVERS, ...HTTP_CONNECTORS]) {
  const lockPath = resolve(TOOLS_DIR, mcpToolLockFileName(id));
  const pulled = existsSync(lockPath);
  const lock = pulled
    ? parseMcpToolLock(readFileSync(lockPath, "utf8"))
    : buildMcpToolLock({ server: id, listedAt: new Date(0), tools: [] });
  const generated = generateMcpToolCatalogSource(lock, {
    importFrom: "../../steps",
  });
  for (const warning of generated.warnings) console.warn(`${id}: ${warning}`);
  const source = [
    ...(pulled ? [] : [NOT_PULLED_MARKER(id)]),
    ...(needsLintDisable(generated.source)
      ? ["/* eslint-disable -- generated */"]
      : []),
    generated.source,
  ].join("\n");
  writeFileSync(resolve(TOOLS_DIR, mcpToolCatalogFileName(id)), source);
}
