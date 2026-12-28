/**
 * Where a work dry run's connection-auth servers get their credentials
 * (plan decision 18): this machine's own key, the project connection
 * through the relay, or neither, with both fixes named. Names only, never
 * values.
 */
import type { OpenCodeMcpServers } from "../../../common/contracts/opencode-mcp";
import {
  availableMachineKey,
  describeCredentialFixes,
} from "./connection-machine-keys";
import type { McpHandshakeReport } from "./poll-mcp-status";
import type { StepConnectionAuthEntry } from "./resolve-step-env";

export type DryRunCredentialSource =
  | {
      name: string;
      connection: string;
      source: "machine-key";
      method: string;
      envNames: string[];
    }
  | { name: string; connection: string; source: "connection" }
  | { name: string; connection: string; source: "missing"; fix: string };

/**
 * The step's enabled connection-auth `remote` servers this machine serves
 * with its own key, by key. A `ref` has no URL until it is resolved, so it
 * always uses the project connection here.
 */
export function machineKeyServers(
  servers: OpenCodeMcpServers | null | undefined,
  hostEnv: Readonly<Record<string, string | undefined>>,
): DryRunCredentialSource[] {
  return Object.entries(servers ?? {}).flatMap(([name, server]) => {
    if (
      server.type !== "remote" ||
      server.auth === undefined ||
      server.disabled === true
    ) {
      return [];
    }
    const key = availableMachineKey(
      {
        connection: server.auth.connection,
        url: server.url,
        machineKeys: server.machineKeys,
      },
      hostEnv,
    );
    if (key === undefined) return [];
    return [
      {
        name,
        connection: server.auth.connection,
        source: "machine-key" as const,
        method: key.method,
        envNames: Object.values(key.envNames),
      },
    ];
  });
}

/**
 * Each relayed server's source from its server-side probe: the project
 * connection when it answered, else missing with both fixes.
 */
export function relayedCredentialSources(input: {
  servers: OpenCodeMcpServers | null | undefined;
  entries: readonly StepConnectionAuthEntry[];
  probes: readonly McpHandshakeReport[];
}): DryRunCredentialSource[] {
  const probed = new Map(input.probes.map((probe) => [probe.name, probe]));
  return input.entries.map(({ key, connection }) => {
    if (probed.get(key)?.healthy === true) {
      return { name: key, connection, source: "connection" as const };
    }
    const server = input.servers?.[key];
    const url = server?.type === "remote" ? server.url : "";
    const machineKeys =
      server?.type === "remote" ? server.machineKeys : undefined;
    return {
      name: key,
      connection,
      source: "missing" as const,
      fix: describeCredentialFixes({ connection, url, machineKeys }),
    };
  });
}
