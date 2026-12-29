/**
 * The SDK's internal copy of the managed connection name format and MCP
 * resource URL normalization (it can't import shared-core, where they live
 * in `src/connections/managed-connections.ts`). The SDK's authoring checks
 * report early what the server checks at push.
 * `packages/shared-core/tests/connections/sdk-copies.test.ts` runs each copy
 * next to its original.
 */
import { z } from "zod";

/** A managed connection's name: lowercase kebab-case, 1–63 characters. */
export const managedConnectionNameSchema = z
  .string()
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, {
    message: "must be lowercase kebab-case (letters, digits and hyphens)",
  });

export type ManagedConnectionName = z.infer<typeof managedConnectionNameSchema>;

/**
 * `url` with its scheme and host lowercased, a default port dropped and a
 * trailing slash removed. Null when `url` isn't an absolute `http(s)` URL or
 * carries a query string, fragment or credentials.
 */
export function normalizeMcpResourceUrl(url: string): string | null {
  if (url.includes("?") || url.includes("#")) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const pathname = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}
