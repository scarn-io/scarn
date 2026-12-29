/**
 * Push's project-connector pass: sends every collected project connector in
 * one `PUT`, even none, since the server marks the ones a push no longer
 * contains as orphaned (plan decision 14). Any API error fails the push.
 */
import { ScarnApiError } from "../errors";
import {
  type ProjectConnectorsClient,
  type PutProjectConnectorsResult,
} from "../connectors/project-connectors-client";
import type { CollectedProjectConnector } from "./collect-connectors";

export type PublishedProjectConnectors = {
  publishedConnectors: string[];
  /** The ids in `publishedConnectors` the project had no connector for before. */
  createdConnectors: string[];
  unchangedConnectors: string[];
  orphanedConnectors: string[];
  reconnectRequiredConnections: PutProjectConnectorsResult["reconnectRequired"];
};

/** What to tell a person whose connection to `connectorId` needs approving again. */
export const connectorApprovalHint = (connectorId: string): string =>
  `run \`scarn connections reconnect ${connectorId}\` or open Settings → Connections`;

/** One log line per connector the push published, kept, orphaned or moved a connection of. */
export function logPublishedProjectConnectors(
  published: PublishedProjectConnectors,
  sourceFiles: ReadonlyMap<string, string>,
  log: (msg: string) => void,
): void {
  const created = new Set(published.createdConnectors);
  for (const id of published.publishedConnectors) {
    const what = created.has(id) ? "new" : "published";
    log(`✓ connector ${id} → ${what} (${sourceFiles.get(id) ?? "?"})`);
  }
  for (const id of published.unchangedConnectors) {
    log(`✓ connector ${id} → unchanged (${sourceFiles.get(id) ?? "?"})`);
  }
  for (const id of published.orphanedConnectors) {
    log(`⚠ connector ${id}: no longer in code; kept for its connection`);
  }
  for (const { connectorId } of published.reconnectRequiredConnections) {
    log(
      `⚠ connector ${connectorId} changed, so its connection needs approval: ${connectorApprovalHint(connectorId)}`,
    );
  }
}

/**
 * Publishes `connectors` and logs the outcome with `log`, or logs nothing
 * when `log` is null (the CLI prints its own "Connectors" section).
 */
export async function publishProjectConnectors(
  connectors: readonly CollectedProjectConnector[],
  projectId: string,
  client: ProjectConnectorsClient,
  log: ((msg: string) => void) | null,
): Promise<PublishedProjectConnectors> {
  let result: PutProjectConnectorsResult;
  try {
    result = await client.put(projectId, {
      connectors: connectors.map((connector) => connector.definition),
    });
  } catch (error) {
    if (!(error instanceof ScarnApiError)) throw error;
    throw new Error(`Could not publish connectors: ${error.message}`, {
      cause: error,
    });
  }
  const published: PublishedProjectConnectors = {
    publishedConnectors: result.published,
    createdConnectors: result.created,
    unchangedConnectors: result.unchanged,
    orphanedConnectors: result.orphaned,
    reconnectRequiredConnections: result.reconnectRequired,
  };
  if (log !== null) {
    logPublishedProjectConnectors(
      published,
      new Map(connectors.map((c) => [c.id, c.sourceFile])),
      log,
    );
  }
  return published;
}
