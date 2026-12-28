/**
 * A catalog HTTP connection serves its connector's current operations, not
 * the ones stored when it was saved, so the tools a run is offered match the
 * lock hash of the SDK it was built with after the catalog changes. Its base
 * URL, read-only switch and key stay the connection's own.
 */
import { connectorById } from "@scarn/sdk/connectors";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";

/**
 * `server` with the operations of catalog connector `preset` when that is an
 * HTTP connector; unchanged for a custom connection or a connector that is
 * gone from the catalog.
 */
export const servedHttpServerOf = (
  preset: string | null,
  server: ManagedHttpConnectionServer,
): ManagedHttpConnectionServer => {
  const connector = preset === null ? undefined : connectorById(preset);
  const catalog = connector?.backend;
  if (catalog?.type !== "http-api") {
    return server;
  }
  return {
    ...server,
    definition: { ...server.definition, operations: catalog.operations },
  };
};
