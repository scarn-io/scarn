/**
 * The `machineKeys` an `mcp-remote` connector's server entry carries (plan
 * decision 18, phase 6): one per `apiKey` method with fields, in `auth`
 * order, with the backend URL and the method's header templates. The worker
 * builds a machine key from them without the catalog. Templates and
 * variable names only, never values. None for any other backend: only the
 * relay serves an `http-api` connector's operations as MCP.
 */
import type {
  McpMachineKey,
  McpMachineKeyOption,
} from "../generated/types.gen";
import type { ConnectorBackend } from "./backend";
import { connectorTemplateNames } from "./connector-urls";
import type { ConnectorAuth, ConnectorOption } from "./define-connector";

export type MachineKeySource = {
  readonly options: Readonly<Record<string, ConnectorOption>>;
  readonly auth?: ConnectorAuth;
  readonly backend?: ConnectorBackend;
};

function usedOptions(
  source: MachineKeySource,
  templates: readonly string[],
): Record<string, McpMachineKeyOption> | undefined {
  const names = new Set(templates.flatMap(connectorTemplateNames));
  const options = Object.entries(source.options).filter(([name]) =>
    names.has(name),
  );
  if (options.length === 0) return undefined;
  return Object.fromEntries(
    options.map(([name, option]) => [
      name,
      {
        ...(option.env === undefined ? {} : { env: option.env }),
        default: option.default,
        choices: Object.keys(option.choices),
      },
    ]),
  );
}

/** The connector's machine keys, or `undefined` when it has none. */
export function compileMachineKeys(
  source: MachineKeySource,
): McpMachineKey[] | undefined {
  const backend = source.backend;
  if (backend?.type !== "mcp-remote") return undefined;
  const keys = Object.entries(source.auth ?? {}).flatMap(
    ([method, signIn]): McpMachineKey[] => {
      if (signIn.type !== "apiKey") return [];
      const fields = Object.entries(signIn.fields);
      if (fields.length === 0) return [];
      const headers = { ...signIn.headers };
      const options = usedOptions(source, [
        backend.url,
        ...Object.values(headers),
      ]);
      return [
        {
          method,
          url: backend.url,
          headers,
          envNames: Object.fromEntries(
            fields.map(([name, field]) => [name, field.env]),
          ),
          ...(options === undefined ? {} : { options }),
        },
      ];
    },
  );
  return keys.length > 0 ? keys : undefined;
}
