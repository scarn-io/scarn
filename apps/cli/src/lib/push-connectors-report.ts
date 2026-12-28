import type { ProjectConnector } from "./connections-key";
import { keyMethodUsage } from "./connections-project-connectors";
import type { PushedConnectors } from "./push-mcp-server-urls";

/**
 * The "Connectors" section `scarn pipelines push` prints after a push: the
 * project connectors it added, the ones whose change moved a connection to
 * needing approval, and the ones no pushed file defines any more. A new
 * connector that signs in and has no connection yet also gets the command
 * that connects it. Prints nothing when the push changed none of these.
 */

const connectHint = (connector: ProjectConnector): string | null => {
  if (!connector.signsIn || connector.connection !== null) return null;
  const oauth = connector.auth.find(
    (method) => method.type === "oauth" && method.available,
  );
  if (oauth !== undefined) {
    return `connect ${connector.id}: run \`scarn connections connect ${connector.id}\``;
  }
  return connector.auth.some((method) => method.type === "apiKey")
    ? `connect ${connector.id}: run \`${keyMethodUsage(connector)}\``
    : null;
};

/**
 * The section's lines for `pushed`. `listConnectors` reads the project's
 * connectors for the connect hints; when it fails, the hints are left out.
 */
export async function pushConnectorsSection(
  pushed: PushedConnectors,
  listConnectors: () => Promise<ProjectConnector[]>,
): Promise<string[]> {
  const created = pushed.created ?? [];
  const approval = [
    ...new Set(pushed.reconnectRequired.map((each) => each.connectorId)),
  ];
  if (
    created.length === 0 &&
    approval.length === 0 &&
    pushed.orphaned.length === 0
  ) {
    return [];
  }
  const lines = ["Connectors"];
  for (const id of created) lines.push(`  ${id}: new`);
  for (const id of approval) {
    lines.push(
      `  ${id}: needs approval: run \`scarn connections reconnect ${id}\` or open Settings → Connections`,
    );
  }
  for (const id of pushed.orphaned) lines.push(`  ${id}: no longer in code`);
  if (created.length > 0) {
    const createdIds = new Set(created);
    const connectors = await listConnectors().catch(() => []);
    for (const connector of connectors) {
      if (connector.source !== "project" || !createdIds.has(connector.id)) {
        continue;
      }
      const hint = connectHint(connector);
      if (hint !== null) lines.push(`  ${hint}`);
    }
  }
  return lines;
}
