/**
 * Finds the project connectors a directory of definition files defines or
 * mounts (plan decisions 12–13): every `defineConnector` value a file
 * exports, and every connector a collected step mounts, except the SDK's own
 * (the catalog's and the library's, see `markBuiltInConnector`).
 *
 * Connectors are deduped by id on their serialized definition, so the same
 * connector mounted with different checks or tools is one connector. A
 * project connector can't take a catalog connector's id or declare `events`.
 */
import { isDeepStrictEqual } from "node:util";
import { currentCatalogConnectorId } from "../connectors/catalog-ids";
import {
  isBuiltInConnector,
  isConnector,
} from "../connectors/connector-handle";
import type { Connector } from "../connectors/define-connector";
import {
  serializeProjectConnector,
  type ProjectConnectorDefinition,
} from "../connectors/project-connector-definition";
import { stepMountedConnectors } from "../steps/step-handle";
import { ScarnError } from "../errors";

/** A project connector found while collecting, and the file it came from. */
export type CollectedProjectConnector = {
  readonly id: string;
  readonly definition: ProjectConnectorDefinition;
  /** The builder file, relative to the collected directory. */
  readonly sourceFile: string;
};

export type FoundConnector = {
  readonly connector: Connector;
  readonly exported: boolean;
};

export type CollectedConnectorEntry = CollectedProjectConnector & {
  /** False when only a step mounted it; an exporting file then takes over `sourceFile`. */
  readonly exported: boolean;
};

/** Collected project connectors by id. */
export type ConnectorEntries = Map<string, CollectedConnectorEntry>;

/** Thrown when a project connector uses a catalog connector's id. */
export class ConnectorIdReservedError extends ScarnError {
  declare readonly code: "CONNECTOR_ID_RESERVED";
  readonly connectorId: string;

  constructor(connectorId: string, sourceFile: string) {
    super(
      "CONNECTOR_ID_RESERVED",
      `CONNECTOR_ID_RESERVED: connector "${connectorId}" (${sourceFile}) uses the id of a catalog connector. ` +
        `Import the catalog connector instead (import { ${importName(connectorId)} } from "@scarn/sdk/connectors"), ` +
        `or give your connector another id.`,
    );
    this.name = "ConnectorIdReservedError";
    this.connectorId = connectorId;
  }
}

/**
 * Thrown when a project connector declares `events`: only Scarn's own
 * integrations deliver events, so only catalog connectors declare them.
 */
export class ConnectorEventsUnsupportedError extends ScarnError {
  declare readonly code: "CONNECTOR_EVENTS_UNSUPPORTED";
  readonly connectorId: string;

  constructor(connectorId: string, sourceFile: string) {
    super(
      "CONNECTOR_EVENTS_UNSUPPORTED",
      `CONNECTOR_EVENTS_UNSUPPORTED: connector "${connectorId}" (${sourceFile}) declares events. ` +
        `Only catalog connectors deliver events; remove events from the connector.`,
    );
    this.name = "ConnectorEventsUnsupportedError";
    this.connectorId = connectorId;
  }
}

function importName(id: string): string {
  return id.replace(/-([a-z0-9])/gu, (_match, next: string) =>
    next.toUpperCase(),
  );
}

/**
 * Every project connector a module reaches: its exported connectors, then
 * the connectors its steps mount and that it doesn't export.
 */
export function connectorsInModule(
  mod: Readonly<Record<string, unknown>>,
  steps: readonly object[],
): FoundConnector[] {
  const found = new Map<Connector, boolean>();
  for (const [exportName, value] of Object.entries(mod)) {
    if (exportName !== "default" && isProjectConnector(value)) {
      found.set(value, true);
    }
  }
  for (const connector of mountedProjectConnectors(steps)) {
    if (!found.has(connector)) found.set(connector, false);
  }
  return [...found].map(([connector, exported]) => ({ connector, exported }));
}

/** The project connectors `steps` mount. */
export function mountedProjectConnectors(
  steps: readonly object[],
): Connector[] {
  return steps.flatMap((step) =>
    stepMountedConnectors(step).filter(isProjectConnector),
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- a module export
function isProjectConnector(value: unknown): value is Connector {
  return isConnector(value) && !isBuiltInConnector(value);
}

/**
 * The connector entries one file adds or updates. Throws on a catalog id, or
 * when an id is already taken by a different definition. Reads `collected`
 * without changing it, so a conflict rejects the whole file.
 */
export function connectorEntriesForFile(
  collected: ConnectorEntries,
  found: readonly FoundConnector[],
  sourceFile: string,
): CollectedConnectorEntry[] {
  const entries: ConnectorEntries = new Map();
  for (const { connector, exported } of found) {
    if (currentCatalogConnectorId(connector.id) !== null) {
      throw new ConnectorIdReservedError(connector.id, sourceFile);
    }
    if (connector.events !== undefined) {
      throw new ConnectorEventsUnsupportedError(connector.id, sourceFile);
    }
    const definition = serializeProjectConnector(connector);
    const existing = entries.get(connector.id) ?? collected.get(connector.id);
    if (existing === undefined) {
      entries.set(connector.id, {
        id: connector.id,
        definition,
        sourceFile,
        exported,
      });
      continue;
    }
    if (!isDeepStrictEqual(existing.definition, definition)) {
      throw new Error(
        `Connector "${connector.id}" is defined twice with different definitions ` +
          `(${existing.sourceFile} and ${sourceFile}). ` +
          `Give each connector a unique id, or define it once and import it.`,
      );
    }
    if (exported && !existing.exported) {
      entries.set(connector.id, { ...existing, sourceFile, exported });
    }
  }
  return [...entries.values()];
}

export function collectedProjectConnectors(
  collected: ConnectorEntries,
): CollectedProjectConnector[] {
  return [...collected.values()].map(({ id, definition, sourceFile }) => ({
    id,
    definition,
    sourceFile,
  }));
}
