import type { ApiKeySignInMethod, Connector } from "@scarn/sdk/connectors";
import { CliError } from "./cli-error";
import type { ProjectConnector } from "./connections-key";
import type { LoopbackSignInTarget } from "./connections-loopback";

/**
 * Project connectors (ADR 0041) in `scarn connections`: the connectors the
 * project's builder files define, as its last push stored them. `connect`
 * signs one in with OAuth by its id through the preset route, `set-key`
 * saves its key connection, `overrides` reads the variables its `apiKey`
 * methods and options name. A connector no pushed file contains any more
 * (orphaned) can't be connected until a push contains it again.
 */

const isProject = (connector: ProjectConnector) =>
  connector.source === "project";

/** The connector ids to suggest when a name matches none: catalog, then the project's. */
export function knownConnectorIds(
  connectors: readonly ProjectConnector[],
): string {
  const catalog = connectors.filter((each) => !isProject(each));
  const project = connectors.filter(
    (each) => isProject(each) && !each.orphaned,
  );
  return [
    `Catalog connectors: ${catalog.map((each) => each.id).join(", ")}.`,
    project.length > 0
      ? `Project connectors: ${project.map((each) => each.id).join(", ")}.`
      : "This project's code defines no connectors.",
  ].join(" ");
}

/** Throws when `connector` is a project connector no pushed file contains any more. */
export function assertNotOrphaned(connector: ProjectConnector): void {
  if (isProject(connector) && connector.orphaned) {
    throw new CliError(
      "invalid_usage",
      `"${connector.id}" is no longer in this project's code, so it can't be connected. Push a file that defines it again, or remove its connection in Settings → Connections.`,
    );
  }
}

/** Throws when `connector` can't get a connection: orphaned, or set up on each machine. */
export function assertConnectable(connector: ProjectConnector): void {
  assertNotOrphaned(connector);
  if (!connector.signsIn) {
    throw new CliError(
      "invalid_usage",
      `"${connector.id}" has nothing to sign in to: each machine sets it up itself (see \`scarn connections overrides\`).`,
    );
  }
}

/** The `set-key` command for `connector`'s first key method, with a placeholder per field. */
export const keyMethodUsage = (connector: ProjectConnector) => {
  const method = connector.auth.find((each) => each.type === "apiKey");
  const fields = (method?.fields ?? [])
    .map((field) => ` --field ${field.name}=<secret name>`)
    .join("");
  return `scarn connections set-key ${connector.id}${fields}`;
};

/** Checks `--option name=choice` flags against the connector's options. */
export function checkedChoices(
  connector: ProjectConnector,
  choices: Readonly<Record<string, string>>,
): Record<string, string> {
  for (const [name, choice] of Object.entries(choices)) {
    const option = connector.options.find((each) => each.name === name);
    if (option === undefined) {
      throw new CliError(
        "invalid_usage",
        `${connector.label} has no option "${name}"${connector.options.length > 0 ? `. Options: ${connector.options.map((each) => each.name).join(", ")}` : ""}.`,
      );
    }
    if (!(choice in option.choices)) {
      throw new CliError(
        "invalid_usage",
        `--option ${name} must be one of ${Object.keys(option.choices).join(", ")}.`,
      );
    }
  }
  return { ...choices };
}

/**
 * The OAuth sign-in for project connector `connector`, started by its id as
 * the preset route takes it. One that signs in with a key only is pointed at
 * `set-key`; `--scope` is refused, since the connector's definition sets its
 * scopes.
 */
export function projectConnectorConnectTarget(
  connector: ProjectConnector,
  input: {
    name: string;
    scopes: readonly string[];
    choices: Readonly<Record<string, string>>;
  },
): LoopbackSignInTarget {
  assertConnectable(connector);
  if (input.name !== connector.id) {
    throw new CliError(
      "invalid_usage",
      `A project connector's connection is named after it, so connect it as "${connector.id}".`,
    );
  }
  if (input.scopes.length > 0) {
    throw new CliError(
      "invalid_usage",
      `"${connector.id}" is defined in this project's code, which sets the scopes it asks for. --scope only applies to a remote server from your MCP config.`,
    );
  }
  const oauth = connector.auth.find((each) => each.type === "oauth");
  if (oauth === undefined) {
    throw new CliError(
      "invalid_usage",
      `${connector.label} signs in with a key. Save one with \`${keyMethodUsage(connector)}\`.`,
    );
  }
  if (!oauth.available) {
    throw new CliError(
      "invalid_usage",
      `${connector.label} can't sign in with OAuth: ${oauth.unavailableMessage ?? "its definition doesn't allow it"}.`,
    );
  }
  const choices = checkedChoices(connector, input.choices);
  return {
    kind: "connect",
    preset: connector.id,
    name: connector.id,
    ...(Object.keys(choices).length > 0 ? { choices } : {}),
    suppliedRedirectUri: oauth.suppliedRedirectUri ?? null,
  };
}

/** What `overrides` reads of a connector: its options and `apiKey` methods. */
export type OverrideConnector = Pick<
  Connector,
  "id" | "label" | "auth" | "options" | "backend"
>;

/**
 * The project connectors `overrides` checks, rebuilt from the project's
 * connector list: each still in code with an `apiKey` method, with its
 * fields' and options' variable names. Header templates aren't listed, so
 * they're left empty; `overrides` never prints them.
 */
export function projectOverrideConnectors(
  connectors: readonly ProjectConnector[],
): OverrideConnector[] {
  return connectors
    .filter((each) => isProject(each) && !each.orphaned)
    .flatMap((connector) => {
      const auth = Object.fromEntries(
        connector.auth
          .filter((method) => method.type === "apiKey")
          .map((method): [string, ApiKeySignInMethod] => [
            method.id,
            {
              type: "apiKey",
              label: method.label ?? method.id,
              fields: Object.fromEntries(
                method.fields.map((field) => [
                  field.name,
                  { label: field.label, env: field.env },
                ]),
              ),
              headers: {},
            },
          ]),
      );
      if (Object.keys(auth).length === 0) return [];
      return [
        {
          id: connector.id,
          label: connector.label,
          auth,
          options: Object.fromEntries(
            connector.options.map((option) => [
              option.name,
              {
                label: option.label,
                default: option.default,
                choices: option.choices,
                ...(option.env === null ? {} : { env: option.env }),
              },
            ]),
          ),
        },
      ];
    });
}
