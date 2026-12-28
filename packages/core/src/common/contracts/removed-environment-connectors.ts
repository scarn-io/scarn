import { connectorById } from "@scarn/sdk/connectors";

/**
 * What replaces a connector an environment (or a Task) used to turn on by
 * id: the connector's handle from `@scarn/sdk/connectors`, mounted in the
 * step's `connectors`, or a connection on the project. Used by the warnings logged
 * when stored rows that still name connectors are read.
 */

/** A connector id as its `@scarn/sdk/connectors` handle name (`cloudflare-observability` → `cloudflareObservability`). */
export const connectorHandleName = (connectorId: string): string =>
  connectorId.replace(/-([a-z0-9])/g, (_, letter: string) =>
    letter.toUpperCase(),
  );

/** `import { datadog, playwright } from "@scarn/sdk/connectors"` for `connectorIds`. */
export const connectorImportStatement = (
  connectorIds: readonly string[],
): string =>
  `import { ${connectorIds.map(connectorHandleName).join(", ")} } from "@scarn/sdk/connectors"`;

/**
 * How to replace `connectorIds`: the import of the ones the catalog knows,
 * and generic advice for the ones it doesn't.
 */
export const connectorReplacementHint = (
  connectorIds: readonly string[],
): string => {
  const known = connectorIds.filter((id) => connectorById(id) !== undefined);
  const unknown = connectorIds.filter((id) => connectorById(id) === undefined);
  const hints = [
    ...(known.length > 0
      ? [
          `mount them in the step's \`connectors\` with \`${connectorImportStatement(known)}\`, or connect them to the project`,
        ]
      : []),
    ...(unknown.length > 0
      ? [
          `${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not in the connector catalog; declare it with \`defineConnector\` in the step's \`connectors\` instead`,
        ]
      : []),
  ];
  return hints.join("; ");
};

/**
 * The warning for `subject` (e.g. `Environment version … (v3)`) whose
 * stored `connectorIds` are no longer turned on.
 */
export const removedConnectorsWarning = (
  subject: string,
  connectorIds: readonly string[],
): string =>
  `${subject} turns on connectors (${connectorIds.join(", ")}), which were removed and are ignored; ${connectorReplacementHint(connectorIds)}`;
