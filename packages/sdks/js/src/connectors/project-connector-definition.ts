/**
 * The definition push sends for a project connector (plan decisions 12–14):
 * the connector minus its tool catalog. `Env.*` values in the backend are in
 * their serialized (JSON) form, which `reviveConnectorBackend` turns back
 * into helpers.
 *
 * Options, their choices, sign-in methods, their fields and health checks
 * are lists, each entry carrying its key, so their authored order survives
 * storage that doesn't keep object key order (Postgres `jsonb`): the first
 * method is the one to suggest and machine keys match in `auth` order.
 * `projectConnectorConfig` turns a definition back into the record shape
 * `defineConnector` takes, in that order.
 *
 * Health checks are the ones written in `defineConnector`. A step's
 * `disableCheck`/`overrideCheck` on a mounted connector stays in that step's
 * compiled checks, so every mount of one connector sends one definition.
 */
import type { ConnectorBackend } from "./backend";
import type { McpCheckInput } from "./connector-checks";
import {
  connectorSignInMethods,
  type ApiKeyField,
  type ApiKeySignInMethod,
  type Connector,
  type ConnectorAuth,
  type ConnectorOption,
  type GitHubAppSignInMethod,
  type OAuthSignInMethod,
  type SignInMethod,
} from "./define-connector";

export type ProjectConnectorChoiceDefinition = {
  readonly value: string;
  readonly label: string;
};

export type ProjectConnectorOptionDefinition = Omit<
  ConnectorOption,
  "choices"
> & {
  readonly name: string;
  readonly choices: readonly ProjectConnectorChoiceDefinition[];
};

export type ProjectConnectorApiKeyFieldDefinition = ApiKeyField & {
  readonly name: string;
};

export type ProjectConnectorSignInMethodDefinition =
  | (OAuthSignInMethod & { readonly id: string })
  | (GitHubAppSignInMethod & { readonly id: string })
  | (Omit<ApiKeySignInMethod, "fields"> & {
      readonly id: string;
      readonly fields: readonly ProjectConnectorApiKeyFieldDefinition[];
    });

export type ProjectConnectorHealthCheckDefinition = McpCheckInput & {
  readonly name: string;
};

export type ProjectConnectorDefinition = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly options: readonly ProjectConnectorOptionDefinition[];
  readonly backend?: ConnectorBackend;
  readonly auth?: readonly ProjectConnectorSignInMethodDefinition[];
  readonly healthChecks?: readonly ProjectConnectorHealthCheckDefinition[];
};

/** A project connector definition in `defineConnector`'s record shape. */
export type ProjectConnectorConfig = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly options: Readonly<Record<string, ConnectorOption>>;
  readonly backend?: ConnectorBackend;
  readonly auth?: ConnectorAuth;
  readonly healthChecks?: Readonly<Record<string, McpCheckInput>>;
};

function toJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function serializeSignInMethod(
  id: string,
  method: SignInMethod,
): ProjectConnectorSignInMethodDefinition {
  if (method.type !== "apiKey") return { id, ...method };
  return {
    id,
    ...method,
    fields: Object.entries(method.fields).map(([name, field]) => ({
      name,
      ...field,
    })),
  };
}

/** The JSON definition of `connector`, without its tools or check overrides. */
export function serializeProjectConnector(
  connector: Connector,
): ProjectConnectorDefinition {
  return toJson({
    id: connector.id,
    label: connector.label,
    description: connector.description,
    options: Object.entries(connector.options).map(([name, option]) => ({
      name,
      ...option,
      choices: Object.entries(option.choices).map(([value, label]) => ({
        value,
        label,
      })),
    })),
    ...(connector.backend === undefined ? {} : { backend: connector.backend }),
    ...(connector.auth === undefined
      ? {}
      : {
          auth: connectorSignInMethods(connector).map(([id, method]) =>
            serializeSignInMethod(id, method),
          ),
        }),
    ...(connector.healthChecks === undefined
      ? {}
      : {
          healthChecks: Object.entries(connector.healthChecks).map(
            ([name, check]) => ({ name, ...check }),
          ),
        }),
  });
}

function signInMethodConfig(
  method: ProjectConnectorSignInMethodDefinition,
): SignInMethod {
  if (method.type !== "apiKey") {
    return Object.fromEntries(
      Object.entries(method).filter(([key]) => key !== "id"),
    ) as OAuthSignInMethod | GitHubAppSignInMethod;
  }
  return {
    type: method.type,
    label: method.label,
    fields: Object.fromEntries(
      method.fields.map(({ name, ...field }) => [name, field]),
    ),
    headers: method.headers,
  };
}

/**
 * `definition` in `defineConnector`'s record shape, each record in the
 * definition's list order. A key listed twice keeps its last entry.
 */
export function projectConnectorConfig(
  definition: ProjectConnectorDefinition,
): ProjectConnectorConfig {
  return {
    id: definition.id,
    label: definition.label,
    description: definition.description,
    options: Object.fromEntries(
      definition.options.map(({ name, choices, ...option }) => [
        name,
        {
          ...option,
          choices: Object.fromEntries(
            choices.map(({ value, label }) => [value, label]),
          ),
        },
      ]),
    ),
    ...(definition.backend === undefined
      ? {}
      : { backend: definition.backend }),
    ...(definition.auth === undefined
      ? {}
      : {
          auth: Object.fromEntries(
            definition.auth.map((method) => [
              method.id,
              signInMethodConfig(method),
            ]),
          ),
        }),
    ...(definition.healthChecks === undefined
      ? {}
      : {
          healthChecks: Object.fromEntries(
            definition.healthChecks.map(({ name, ...check }) => [name, check]),
          ),
        }),
  };
}
