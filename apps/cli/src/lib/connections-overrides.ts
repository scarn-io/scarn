import {
  listConnectors,
  machineOverrideFor,
  machineOverrideMethod,
  machineOverrideNames,
  MachineOverrideOptionError,
} from "@scarn/sdk/connectors";
import type { ProjectConnector } from "./connections-key";
import {
  projectOverrideConnectors,
  type OverrideConnector,
} from "./connections-project-connectors";

/**
 * `scarn connections overrides`: the catalog and project connectors this
 * machine calls directly with keys from its `.scarn/.env` (machine overrides,
 * plan decision 21), skipping the project's connection. Prints variable names and option
 * choices only, never a key value.
 */

/** What the project says about a connector: its connection's option choices and how many machines override it. */
export type ProjectConnectorView = {
  connectionChoices: Readonly<Record<string, string>>;
  machineOverrides: number;
};

const machinesLine = (count: number, connectorId: string): string =>
  count === 1
    ? `  1 machine in this project uses its own key for ${connectorId}.`
    : `  ${String(count)} machines in this project use their own key for ${connectorId}.`;

const sourceText = (
  source: "env" | "connection" | "default",
  env: string | undefined,
): string => {
  switch (source) {
    case "env":
      return `from ${env ?? "the environment"}`;
    case "connection":
      return "from the project's connection";
    case "default":
      return "default";
  }
};

function overrideLines(
  connector: OverrideConnector,
  env: Readonly<Record<string, string>>,
  project: ProjectConnectorView | undefined,
): string[] {
  const found = machineOverrideMethod(connector, env);
  if (found === undefined) return [];
  const [methodId, method] = found;
  const fieldEnvs = Object.values(method.fields).map((field) => field.env);
  const lines = [
    `${connector.id} (${connector.label}): method ${methodId}, reads ${fieldEnvs.join(", ")}`,
  ];
  try {
    const override = machineOverrideFor(
      connector,
      env,
      project?.connectionChoices,
    );
    for (const [name, choice] of Object.entries(override?.choices ?? {})) {
      lines.push(
        `  ${name}: ${choice.value} (${sourceText(choice.source, connector.options[name]?.env)})`,
      );
    }
  } catch (error) {
    if (!(error instanceof MachineOverrideOptionError)) throw error;
    lines.push(
      `  ${error.option}: ${error.env} is not one of the option's choices, so runs using ${connector.id} fail.`,
    );
  }
  if (project !== undefined && project.machineOverrides > 0) {
    lines.push(machinesLine(project.machineOverrides, connector.id));
  }
  return lines;
}

/**
 * What `overrides` reports from the project's connector list: the view of
 * each connector, and the catalog followed by the project's own connectors.
 */
export function projectOverrideInputs(
  connectors: readonly ProjectConnector[],
): {
  project: Map<string, ProjectConnectorView>;
  connectors: OverrideConnector[];
} {
  return {
    project: new Map(
      connectors.map((connector) => [
        connector.id,
        {
          connectionChoices: connector.connection?.optionChoices ?? {},
          machineOverrides: connector.machineOverrides,
        },
      ]),
    ),
    connectors: [...listConnectors(), ...projectOverrideConnectors(connectors)],
  };
}

export const hasMachineOverrides = (
  env: Readonly<Record<string, string>>,
  connectors: readonly OverrideConnector[] = listConnectors(),
): boolean => machineOverrideNames(connectors, env).length > 0;

/**
 * The lines `scarn connections overrides` prints for `env` (the project's
 * `.scarn/.env`). `project` maps connector id to what the project says, or
 * is undefined when it couldn't be read; options then skip the connection's
 * choices. `connectors` defaults to the catalog; pass the project's
 * connectors after it to report theirs too.
 */
export function machineOverrideReport(
  env: Readonly<Record<string, string>>,
  project: ReadonlyMap<string, ProjectConnectorView> | undefined,
  connectors: readonly OverrideConnector[] = listConnectors(),
): string[] {
  const lines = connectors.flatMap((connector) =>
    overrideLines(connector, env, project?.get(connector.id)),
  );
  return lines.length > 0
    ? lines
    : [
        "This machine uses no key of its own: no connector's key variables are all set in .scarn/.env.",
      ];
}
