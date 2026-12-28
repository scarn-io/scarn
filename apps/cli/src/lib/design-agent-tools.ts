import {
  buildAgentToolsManifest,
  listMcpServerTools,
  missingRequiredEnv,
  type AgentToolsManifest,
  type DiscoveredAgentTools,
  type ManifestServerListing,
  type McpToolLister,
} from "@scarn/worker";
import type { BaseReporter } from "./reporter-types";
import {
  resolveManagedConnections,
  type ManagedConnectionsPorts,
} from "./design-managed-connections";
import { manifestMcpToolLocks } from "./design-mcp-tool-locks";
import type { LockedServer } from "./mcp-pull-context";

/**
 * The design preflight's tool-discovery step (D12–D14): find the MCP servers
 * and skills the repository defines, start each server on the host to list
 * its tools, and write the result as `discovered-tools.json` outside the
 * repository for the designer to read.
 *
 * A server whose URL is one of the project's listed connections' resource is
 * never started: its tools come from that connection, listed by the API (see
 * `design-managed-connections.ts`), and the project's connections are
 * recorded too.
 *
 * Servers that `scarn mcp pull` has locked (`mcp/<server>.lock.json` in the
 * builder directory) are marked with their lock, and whether the tools just
 * listed still match it, so the designer can bind the existing catalog as a
 * connector's `tools` instead of pulling again.
 *
 * Nothing here is fatal. A server missing a `requiredEnv` variable is not
 * started; a server that fails or times out is recorded; and if the step
 * itself fails, the session continues without a manifest.
 */

export interface AgentToolsPorts extends ManagedConnectionsPorts {
  /** Run repo discovery (`discoverRepoAgentTools`) on the project root. */
  discoverAgentTools(): Promise<DiscoveredAgentTools>;
  /** `process.env` merged with `.scarn/.env`, which wins. */
  readToolEnv(): Promise<Record<string, string>>;
  /** Starts, lists and stops one server. */
  mcpToolLister: McpToolLister;
  /** The `scarn mcp pull` locks in the builder's `mcp/` (`readMcpToolLocks`). */
  readMcpToolLocks(): Promise<LockedServer[]>;
  /** Persist the manifest for `owner/slug`; returns its absolute path. */
  writeAgentToolsManifest(input: {
    owner: string;
    slug: string;
    manifest: AgentToolsManifest;
  }): Promise<string>;
}

export function announceMcpToolListing(count: number): string {
  return count === 1
    ? "Starting 1 MCP server from your repo to list its tools…"
    : `Starting ${String(count)} MCP servers from your repo to list their tools…`;
}

/**
 * Discover, list and write the manifest. Resolves to the manifest's path, or
 * `null` when it could not be written.
 */
export async function ensureAgentToolsManifest(input: {
  baseUrl: string;
  projectId: string;
  project: string;
  owner: string;
  slug: string;
  reporter: BaseReporter;
  ports: AgentToolsPorts;
  now?: () => Date;
  timeoutMs?: number;
}): Promise<string | null> {
  const { reporter, ports } = input;
  try {
    const [discovered, env, managed] = await Promise.all([
      ports.discoverAgentTools(),
      ports.readToolEnv(),
      resolveManagedConnections({
        baseUrl: input.baseUrl,
        projectId: input.projectId,
        ports,
      }),
    ]);
    if (managed.listFailure !== undefined) {
      reporter.warn(
        `Could not check this project's MCP connections: ${managed.listFailure}`,
      );
    }

    const connectionListings = new Map(
      discovered.servers.flatMap((server) => {
        const listing = managed.connectionForServer(server);
        return listing === null ? [] : [[server.name, listing] as const];
      }),
    );
    const localServers = discovered.servers.filter(
      (server) => !connectionListings.has(server.name),
    );
    const startable = localServers.filter(
      (server) => missingRequiredEnv(server, env).length === 0,
    );
    const task =
      startable.length > 0
        ? reporter.startActivity(announceMcpToolListing(startable.length))
        : undefined;
    const listings: Map<string, ManifestServerListing> =
      await listMcpServerTools({
        servers: localServers,
        env,
        lister: ports.mcpToolLister,
        ...(input.timeoutMs === undefined
          ? {}
          : { timeoutMs: input.timeoutMs }),
      });
    const listed = [...listings.values()].filter(
      (listing) => listing.availability.status === "available",
    ).length;

    for (const [name, listing] of connectionListings) {
      listings.set(name, listing);
    }

    const locks = await readLocks(ports, reporter);
    const manifest = buildAgentToolsManifest({
      project: input.project,
      generatedAt: (input.now ?? (() => new Date()))(),
      discovered,
      listings,
      connections: managed.connections,
      ...(locks === undefined
        ? {}
        : { locks: manifestMcpToolLocks(locks, listings) }),
    });
    task?.succeed(
      `Listed the tools of ${String(listed)} of ${String(startable.length)} MCP server(s)`,
    );
    for (const server of manifest.servers) {
      if (server.availability.status !== "available") {
        reporter.warn(
          `MCP server ${server.name} (${server.source}): ${server.availability.status}: ${server.availability.reason}`,
        );
      }
    }
    for (const lock of manifest.locks ?? []) {
      if (lock.status === "unreadable") {
        reporter.warn(`MCP tool lock ${lock.file}: ${lock.reason}`);
      } else if (lock.drift === "drifted") {
        reporter.warn(
          `MCP server ${lock.server}'s tools changed since ${lock.file}; run \`scarn mcp pull ${lock.server}\` to update it.`,
        );
      }
    }

    const manifestPath = await ports.writeAgentToolsManifest({
      owner: input.owner,
      slug: input.slug,
      manifest,
    });
    reporter.success(
      `Found ${String(manifest.servers.length)} MCP server(s) and ${String(manifest.skills.length)} skill(s) in this repository`,
    );
    return manifestPath;
  } catch (error) {
    reporter.warn(
      "Could not record this repository's MCP servers and skills for the " +
        `designer: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

async function readLocks(
  ports: AgentToolsPorts,
  reporter: BaseReporter,
): Promise<LockedServer[] | undefined> {
  try {
    return await ports.readMcpToolLocks();
  } catch (error) {
    reporter.warn(
      `Could not read the MCP tool locks: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}
