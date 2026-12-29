/**
 * Machine overrides (ADR 0035 decisions 9–11, plan decision 21): a machine
 * whose `.scarn/.env` sets every field's `env` of one of a connector's
 * `apiKey` methods calls the connector's server directly with that method's
 * headers, skipping the relay. Pure: the caller passes the host's variables.
 */
import {
  fillConnectorTemplate,
  resolveConnectorUrl,
  type ApiKeySignInMethod,
  type Connector,
} from "./define-connector";
import { ScarnError } from "../errors";

/** The method a machine override uses and the variable names it reads; never values. */
export type MachineOverrideNames = {
  connectorId: string;
  methodId: string;
  /** The method's field variables, then the option variables read, in catalog order. */
  envNames: string[];
};

export type MachineOverride = MachineOverrideNames & {
  /** The server URL for the resolved option choices; undefined without a remote server. */
  url: string | undefined;
  /** The method's headers with its fields and the option choices filled in. */
  headers: Record<string, string>;
  /** The option choices used, and where each came from. */
  choices: Record<
    string,
    { value: string; source: "env" | "connection" | "default" }
  >;
  /** The field values, for a log masker. */
  secretValues: string[];
};

export class MachineOverrideOptionError extends ScarnError {
  constructor(
    readonly connectorId: string,
    readonly option: string,
    readonly env: string,
  ) {
    super(
      "MACHINE_OVERRIDE_OPTION_INVALID",
      `${env} picks connector "${connectorId}" option "${option}", but its value is not one of the option's choices.`,
    );
    this.name = "MachineOverrideOptionError";
  }
}

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== "";

/**
 * The first `apiKey` method in `auth`, in catalog order, whose every
 * field's `env` is set (non-empty) in `env`. None for an `http` connector:
 * only the relay serves its operations as MCP.
 */
export function machineOverrideMethod(
  connector: Pick<Connector, "auth"> & Partial<Pick<Connector, "backend">>,
  env: Readonly<Record<string, string | undefined>>,
): [methodId: string, method: ApiKeySignInMethod] | undefined {
  if (connector.backend?.type === "http-api") return undefined;
  for (const [methodId, method] of Object.entries(connector.auth ?? {})) {
    if (method.type !== "apiKey") continue;
    const fields = Object.values(method.fields);
    if (fields.length > 0 && fields.every((field) => isSet(env[field.env]))) {
      return [methodId, method];
    }
  }
  return undefined;
}

/**
 * The override `env` gives `connector`, or `undefined` when no `apiKey`
 * method has all its variables set. Each option reads its `env` first, then
 * `connectionChoices` (the project connection's), then its default. Throws
 * {@link MachineOverrideOptionError} when an option variable names a choice
 * the option doesn't list.
 */
export function machineOverrideFor(
  connector: Pick<Connector, "id" | "auth" | "options" | "backend">,
  env: Readonly<Record<string, string | undefined>>,
  connectionChoices: Readonly<Record<string, string>> = {},
): MachineOverride | undefined {
  const found = machineOverrideMethod(connector, env);
  if (found === undefined) return undefined;
  const [methodId, method] = found;
  const envNames: string[] = [];
  const values: Record<string, string> = {};
  const secretValues: string[] = [];
  for (const [name, field] of Object.entries(method.fields)) {
    const value = env[field.env]?.trim() ?? "";
    values[name] = value;
    secretValues.push(value);
    envNames.push(field.env);
  }
  const choices: MachineOverride["choices"] = {};
  for (const [name, option] of Object.entries(connector.options)) {
    const fromEnv = option.env === undefined ? undefined : env[option.env];
    if (option.env !== undefined && isSet(fromEnv)) {
      const value = fromEnv.trim();
      if (!Object.hasOwn(option.choices, value)) {
        throw new MachineOverrideOptionError(connector.id, name, option.env);
      }
      choices[name] = { value, source: "env" };
      envNames.push(option.env);
      continue;
    }
    const fromConnection = connectionChoices[name];
    choices[name] =
      fromConnection !== undefined &&
      Object.hasOwn(option.choices, fromConnection)
        ? { value: fromConnection, source: "connection" }
        : { value: option.default, source: "default" };
  }
  const chosen = Object.fromEntries(
    Object.entries(choices).map(([name, { value }]) => [name, value]),
  );
  return {
    connectorId: connector.id,
    methodId,
    envNames,
    url: resolveConnectorUrl(connector, chosen),
    headers: Object.fromEntries(
      Object.entries(method.headers).map(([header, template]) => [
        header,
        fillConnectorTemplate(template, { ...chosen, ...values }),
      ]),
    ),
    choices,
    secretValues,
  };
}

/**
 * The override names `env` gives each of `connectors` (names only, for a
 * machine report). A connector whose option variable is invalid still
 * reports its method's field names.
 */
export function machineOverrideNames(
  connectors: readonly (Pick<Connector, "id" | "auth" | "options"> &
    Partial<Pick<Connector, "backend">>)[],
  env: Readonly<Record<string, string | undefined>>,
): MachineOverrideNames[] {
  return connectors.flatMap((connector) => {
    const found = machineOverrideMethod(connector, env);
    if (found === undefined) return [];
    const [methodId, method] = found;
    const optionEnvs = Object.values(connector.options).flatMap((option) =>
      option.env !== undefined && isSet(env[option.env]) ? [option.env] : [],
    );
    return [
      {
        connectorId: connector.id,
        methodId,
        envNames: [
          ...Object.values(method.fields).map((field) => field.env),
          ...optionEnvs,
        ],
      },
    ];
  });
}
