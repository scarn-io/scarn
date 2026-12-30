import { describe, expect, test } from "bun:test";
import {
  CATALOG_CONNECTOR_IDS as CATALOG_CONNECTOR_IDS_COPY,
  CONNECTORS,
  LEGACY_CONNECTOR_IDS as LEGACY_CONNECTOR_IDS_COPY,
} from "@scarn/sdk/connectors";
import {
  CATALOG_CONNECTOR_IDS,
  LEGACY_CONNECTOR_IDS,
} from "../../src/connections/catalog-connector-ids";
import {
  managedConnectionNameSchema as managedConnectionNameCopySchema,
  normalizeMcpResourceUrl as normalizeMcpResourceUrlCopy,
} from "../../../sdks/js/src/managed-connections";
import {
  managedConnectionNameSchema,
  normalizeMcpResourceUrl,
} from "../../src/connections/managed-connections";

/**
 * The SDK keeps an internal copy of the managed connection name format and
 * MCP resource URL normalization (its connector and library checks use them
 * before push). The copy runs here next to the original on the same cases.
 */
describe("SDK managed connection copy", () => {
  const names: unknown[] = [
    "notion",
    "acme-docs",
    "a",
    "a1-b2-c3",
    "a".repeat(63),
    "a".repeat(64),
    "",
    "Notion",
    "a_b",
    "a b",
    "-a",
    "a-",
    "a--b",
    42,
    null,
  ];

  test.each(names)("parses name %j the same way", (name) => {
    const original = managedConnectionNameSchema.safeParse(name);
    const copy = managedConnectionNameCopySchema.safeParse(name);
    expect(copy.success).toBe(original.success);
    expect(copy.data).toEqual(original.data);
    expect(copy.error?.issues.map((issue) => issue.message)).toEqual(
      original.error?.issues.map((issue) => issue.message),
    );
  });

  const urls: string[] = [
    "https://mcp.notion.com/mcp",
    "HTTPS://MCP.Notion.COM/mcp",
    "https://mcp.notion.com:443/mcp",
    "https://mcp.notion.com/mcp/",
    "https://mcp.notion.com:8443/mcp",
    "http://localhost:3000/",
    "http://mcp.notion.com:80/mcp//",
    "https://mcp.notion.com/mcp?x=1",
    "https://mcp.notion.com/mcp#frag",
    "https://user:pw@mcp.notion.com/mcp",
    "mcp.notion.com/mcp",
    "ftp://mcp.notion.com/mcp",
    "",
  ];

  test.each(urls)("normalizes %j the same way", (url) => {
    expect(normalizeMcpResourceUrlCopy(url)).toBe(normalizeMcpResourceUrl(url));
  });
});

/**
 * The SDK keeps a copy of the catalog's connector ids, which its
 * `CONNECTORS` catalog is typed against.
 */
describe("SDK catalog connector ids copy", () => {
  test("matches the original and CONNECTORS", () => {
    expect([...CATALOG_CONNECTOR_IDS_COPY]).toEqual([...CATALOG_CONNECTOR_IDS]);
    expect<string[]>([...CATALOG_CONNECTOR_IDS].sort()).toEqual(
      Object.keys(CONNECTORS).sort(),
    );
  });

  test("legacy ids match the SDK's", () => {
    expect(LEGACY_CONNECTOR_IDS_COPY).toEqual(LEGACY_CONNECTOR_IDS);
  });
});
