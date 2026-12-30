/**
 * The pieces of a `GET /projects/:projectId/connectors` entry that don't
 * depend on where the connector comes from, and the entry for a project
 * connector (ADR 0041) built from its stored definition.
 *
 * A project connector's connection is the one whose `project_connector_id`
 * points at it. Its first `oauth` method is started through the custom
 * OAuth flow on its resolved URL (see `start-project-connector-connection`)
 * and is available unless that flow can't run for it; any other `oauth`
 * method is held back with `oauth_unavailable`. Its `apiKey` methods are
 * available like a catalog connector's.
 * Options, choices, `auth` methods and fields keep the order the definition lists
 * them in.
 */
import {
  connectorSignInMethods,
  connectorSignsIn,
  isSetOnEachMachine,
  projectConnectorConfig,
  type Connector,
  type ProjectConnectorConfig,
  type ProjectConnectorDefinition,
  type SignInMethod,
} from "@scarn/sdk/connectors";
import type { MachineOverrideCounts } from "@scarn/core/machines/machine/domain/machine";
import type { ProjectConnectorEntity } from "../../project-connector/domain/project-connector-entity";
import type {
  ProjectConnectorConnectionContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
  ProjectConnectorOptionContract,
} from "../contracts/project-connector-contracts";
import {
  oauthMethodOf,
  projectConnectorOAuthProblem,
} from "./project-connector-connect";

export const AVAILABLE = {
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
} as const;

/** A sign-in method the connector list shows: `githubApp` isn't listed yet. */
export type ListedSignInMethod = Exclude<SignInMethod, { type: "githubApp" }>;

/** The connector's sign-in methods the connector list shows, in catalog order. */
export const listedSignInMethods = (
  connector: Pick<Connector, "auth">,
): [id: string, method: ListedSignInMethod][] =>
  connectorSignInMethods(connector).filter(
    (entry): entry is [string, ListedSignInMethod] =>
      entry[1].type !== "githubApp",
  );

export const methodBase = (id: string, method: ListedSignInMethod) => ({
  id,
  type: method.type,
  label: method.label ?? null,
  fields:
    method.type === "apiKey"
      ? Object.entries(method.fields).map(([name, field]) => ({
          name,
          label: field.label,
          env: field.env,
        }))
      : [],
});

export const optionContracts = (
  options: Connector["options"],
): ProjectConnectorOptionContract[] =>
  Object.entries(options).map(([name, option]) => ({
    name,
    label: option.label,
    env: option.env ?? null,
    default: option.default,
    choices: { ...option.choices },
  }));

/** Why the OAuth method `id` can't be started, or null when it can. */
const oauthMethodProblem = (
  config: ProjectConnectorConfig,
  id: string,
): string | null =>
  oauthMethodOf(config)?.[0] === id
    ? projectConnectorOAuthProblem(config)
    : `${config.label} signs in with OAuth through its first OAuth method only`;

const projectMethodContract = (
  config: ProjectConnectorConfig,
  id: string,
  method: ListedSignInMethod,
): ProjectConnectorMethodContract => {
  const problem =
    method.type === "apiKey" ? null : oauthMethodProblem(config, id);
  const redirectUri =
    method.type === "oauth" ? method.client?.redirectUri : undefined;
  return problem === null
    ? {
        ...methodBase(id, method),
        ...(redirectUri === undefined
          ? {}
          : { suppliedRedirectUri: redirectUri }),
        ...AVAILABLE,
      }
    : {
        ...methodBase(id, method),
        available: false,
        unavailableReason: "oauth_unavailable",
        unavailableMessage: problem,
      };
};

/** A stored project connector as the project's connector list shows it. */
export const projectConnectorEntry = (
  connector: ProjectConnectorEntity,
  overrideCounts: MachineOverrideCounts,
  connection: ProjectConnectorConnectionContract | null,
): ProjectConnectorContract => {
  const definition = projectConnectorConfig(
    connector.definition as ProjectConnectorDefinition,
  );
  const signIn: Pick<Connector, "auth"> = { auth: definition.auth };
  const auth = listedSignInMethods(signIn).map(([id, method]) =>
    projectMethodContract(definition, id, method),
  );
  return {
    id: connector.connectorId,
    source: "project",
    orphaned: connector.isOrphaned,
    label: definition.label,
    description: definition.description,
    options: optionContracts(definition.options),
    auth,
    signsIn: connectorSignsIn(signIn),
    isSetOnEachMachine: isSetOnEachMachine(signIn),
    oauthStartable: auth.some(
      (method) => method.type === "oauth" && method.available,
    ),
    connection,
    machineOverrides: overrideCounts[connector.connectorId] ?? 0,
  };
};
