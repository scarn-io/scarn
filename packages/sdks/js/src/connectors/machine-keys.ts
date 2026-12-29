/**
 * Machine keys from a server entry's compiled `machineKeys` (plan decision
 * 18): the first key, in `auth` order, whose every field variable is set
 * in the machine's environment serves the connector with the machine's own
 * key. Pure: the caller passes the host's variables. A catalog connector's
 * row pushed before `machineKeys` existed gets the same keys from
 * {@link compileMachineKeys}.
 */
import type { McpMachineKey } from "../generated/types.gen";
import {
  connectorTemplateNames,
  fillConnectorTemplate,
} from "./connector-urls";
import {
  MachineOverrideOptionError,
  type MachineOverride,
} from "./machine-overrides";

export { compileMachineKeys } from "./compile-machine-keys";

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== "";

/** The first key whose every field variable is set (non-empty) in `env`. */
export function machineKeyMethod(
  keys: readonly McpMachineKey[] | undefined,
  env: Readonly<Record<string, string | undefined>>,
): McpMachineKey | undefined {
  return keys?.find((key) => {
    const names = Object.values(key.envNames);
    return names.length > 0 && names.every((name) => isSet(env[name]));
  });
}

/** Every URL the key's template resolves to, one per combination of the options it uses. */
export function machineKeyUrls(key: McpMachineKey): string[] {
  let combinations: Record<string, string>[] = [{}];
  for (const name of new Set(connectorTemplateNames(key.url))) {
    const choices = key.options?.[name]?.choices ?? [];
    combinations = combinations.flatMap((values) =>
      choices.map((choice) => ({ ...values, [name]: choice })),
    );
  }
  return combinations.map((values) => fillConnectorTemplate(key.url, values));
}

/**
 * The override `key` gives the connection named `connection` under `env`:
 * the URL and headers filled from the field variables and the option
 * choices. Each option reads its variable first, then `connectionChoices`
 * (the project connection's), then its default. Throws
 * {@link MachineOverrideOptionError} when an option variable names a choice
 * the option doesn't list, and when a field variable isn't set.
 */
export function resolveMachineKey(
  connection: string,
  key: McpMachineKey,
  env: Readonly<Record<string, string | undefined>>,
  connectionChoices: Readonly<Record<string, string>> = {},
): MachineOverride {
  const envNames: string[] = [];
  const values: Record<string, string> = {};
  const secretValues: string[] = [];
  for (const [field, name] of Object.entries(key.envNames)) {
    const value = env[name]?.trim() ?? "";
    if (value === "") {
      throw new Error(`${name} must be set to use machine key "${key.method}"`);
    }
    values[field] = value;
    secretValues.push(value);
    envNames.push(name);
  }
  const choices: MachineOverride["choices"] = {};
  for (const [name, option] of Object.entries(key.options ?? {})) {
    const fromEnv = option.env === undefined ? undefined : env[option.env];
    if (option.env !== undefined && isSet(fromEnv)) {
      const value = fromEnv.trim();
      if (!option.choices.includes(value)) {
        throw new MachineOverrideOptionError(connection, name, option.env);
      }
      choices[name] = { value, source: "env" };
      envNames.push(option.env);
      continue;
    }
    const fromConnection = connectionChoices[name];
    choices[name] =
      fromConnection !== undefined && option.choices.includes(fromConnection)
        ? { value: fromConnection, source: "connection" }
        : { value: option.default, source: "default" };
  }
  const chosen = Object.fromEntries(
    Object.entries(choices).map(([name, { value }]) => [name, value]),
  );
  return {
    connectorId: connection,
    methodId: key.method,
    envNames,
    url: fillConnectorTemplate(key.url, chosen),
    headers: Object.fromEntries(
      Object.entries(key.headers).map(([header, template]) => [
        header,
        fillConnectorTemplate(template, { ...chosen, ...values }),
      ]),
    ),
    choices,
    secretValues,
  };
}

/** Whether the key leaves an option to the project connection's choice under `env`. */
export function machineKeyNeedsConnectionChoices(
  key: McpMachineKey,
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Object.values(key.options ?? {}).some(
    (option) => option.env === undefined || !isSet(env[option.env]),
  );
}
