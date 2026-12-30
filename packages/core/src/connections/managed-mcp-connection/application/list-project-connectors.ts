import {
  connectorSignsIn,
  isSetOnEachMachine,
  listConnectors,
  type Connector,
} from "@scarn/sdk/connectors";
import { currentCatalogConnectorId } from "@scarn/shared-core/connections";
import type { ProjectConnectorRepo } from "@scarn/core/connections/project-connector/application/project-connector-repo";
import type { ProjectConnectorEntity } from "@scarn/core/connections/project-connector/domain/project-connector-entity";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { countProjectMachineOverrides } from "@scarn/core/machines/machine/application/count-machine-overrides";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import type {
  ProjectConnectorConnectionContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
} from "../contracts/project-connector-contracts";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { requireConnectionReader } from "./managed-connection-access";
import {
  managedConnectionToContract,
  type ManagedConnectionContractMapperDeps,
} from "./managed-connection-contract-mapper";
import {
  confidentialClientKey,
  type ManagedConnectionPresets,
} from "./managed-connection-preset";
import {
  managedConfidentialClientNotConfigured,
  type ManagedConfidentialClients,
} from "./managed-confidential-clients";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import {
  AVAILABLE,
  listedSignInMethods,
  methodBase,
  type ListedSignInMethod,
  optionContracts,
  projectConnectorEntry,
} from "./project-connector-entries";

type ListProjectConnectorsDeps = ManagedConnectionContractMapperDeps & {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionPresets: ManagedConnectionPresets;
  managedConfidentialClients: Pick<ManagedConfidentialClients, "clientIdFor">;
  timeProvider: TimeProvider;
  machineRepo: Pick<MachineRepo, "countOverridesByProject">;
  projectConnectorRepo: Pick<ProjectConnectorRepo, "listByProject">;
};

const methodContract = (
  connector: Connector,
  id: string,
  method: ListedSignInMethod,
  presets: ManagedConnectionPresets,
  configuredClientIds: ReadonlyMap<string, string | null>,
): ProjectConnectorMethodContract => {
  const base = methodBase(id, method);
  switch (method.type) {
    case "apiKey":
      return { ...base, ...AVAILABLE };
    case "oauth": {
      const resolved = presets.resolve(connector.id);
      if (
        resolved.status === "ok" &&
        resolved.preset.clientRegistration === "confidential" &&
        (configuredClientIds.get(connector.id) ?? null) === null
      ) {
        return {
          ...base,
          available: false,
          unavailableReason: "oauth_not_configured",
          unavailableMessage: managedConfidentialClientNotConfigured(
            connector.label,
          ).message,
        };
      }
      if (resolved.status === "ok") {
        return { ...base, ...AVAILABLE };
      }
      return {
        ...base,
        available: false,
        unavailableReason: "oauth_unavailable",
        unavailableMessage:
          resolved.status === "unknown"
            ? `${connector.label} has no OAuth preset`
            : resolved.message,
      };
    }
  }
};

/**
 * Each confidential preset's operator-set client ID, read under its client
 * key and keyed by connector id, or null when unset.
 */
const confidentialClientIds = async (
  deps: Pick<
    ListProjectConnectorsDeps,
    "managedConnectionPresets" | "managedConfidentialClients"
  >,
): Promise<Map<string, string | null>> => {
  const keys = listConnectors().flatMap((connector) => {
    const resolved = deps.managedConnectionPresets.resolve(connector.id);
    return resolved.status === "ok" &&
      resolved.preset.clientRegistration === "confidential"
      ? [
          [
            connector.id,
            confidentialClientKey(connector.id, resolved.preset),
          ] as const,
        ]
      : [];
  });
  return new Map(
    await Promise.all(
      keys.map(
        async ([id, key]) =>
          [id, await deps.managedConfidentialClients.clientIdFor(key)] as const,
      ),
    ),
  );
};

const createdFrom = (connection: ManagedConnectionEntity, connectorId: string) =>
  connection.preset !== null &&
  (currentCatalogConnectorId(connection.preset) ?? connection.preset) ===
    connectorId;

/**
 * The connection a connector's row shows: the one named after the
 * connector, else the first created from it, under its current or a legacy
 * preset key.
 */
const connectionFor = (
  connectorId: string,
  connections: readonly ManagedConnectionEntity[],
): ManagedConnectionEntity | undefined =>
  connections.find(
    (connection) =>
      createdFrom(connection, connectorId) && connection.name === connectorId,
  ) ?? connections.find((connection) => createdFrom(connection, connectorId));

/**
 * The connection a project connector's row shows: the one named after its
 * connector id, else the first created from it.
 */
const projectConnectionFor = (
  connector: ProjectConnectorEntity,
  connections: readonly ManagedConnectionEntity[],
): ManagedConnectionEntity | undefined => {
  const fromConnector = connections.filter(
    (connection) => connection.projectConnectorId === connector.id,
  );
  return (
    fromConnector.find(
      (connection) => connection.name === connector.connectorId,
    ) ?? fromConnector[0]
  );
};

const connectionEntry = async (
  stored: ManagedConnectionEntity,
  deps: ListProjectConnectorsDeps,
  now: Date,
): Promise<ProjectConnectorConnectionContract> => {
  const shown = await managedConnectionToContract(stored, deps, undefined, now);
  return {
    id: shown.id,
    name: shown.name,
    state: shown.state,
    reasonCode: shown.reasonCode,
    method: stored.method,
    optionChoices: { ...stored.optionChoices },
    fields: stored.keyFields === null ? null : { ...stored.keyFields },
  };
};

/**
 * Every connector the project can use: each catalog connector in catalog
 * order, then each project connector its pushes stored (orphaned ones too)
 * by connector id. Each shows its options, its `auth` sign-in methods (an
 * `apiKey` method is always available; an `oauth` method only when the start
 * route would accept it, which for a confidential preset means the operator
 * has set its client),
 * and the project's connection made from it (matched by `preset` for a
 * catalog connector, by `project_connector_id` for a project connector),
 * with a lapsed connect shown as expired. Requires membership.
 */
export const listProjectConnectors = async (
  input: { projectId: UuidV7 },
  deps: ListProjectConnectorsDeps,
): Promise<ProjectConnectorContract[]> => {
  await requireConnectionReader(deps.userAuthz, input.projectId);
  const [connections, overrideCounts, configuredClientIds, projectConnectors] =
    await Promise.all([
      deps.managedConnectionRepo.listByProject(input.projectId),
      countProjectMachineOverrides(input.projectId, {
        machineRepo: deps.machineRepo,
      }),
      confidentialClientIds(deps),
      deps.projectConnectorRepo.listByProject(input.projectId),
    ]);
  const now = deps.timeProvider.now();
  const catalog = await Promise.all(
    listConnectors().map(async (connector) => {
      const auth = listedSignInMethods(connector).map(([id, method]) =>
        methodContract(
          connector,
          id,
          method,
          deps.managedConnectionPresets,
          configuredClientIds,
        ),
      );
      const stored = connectionFor(connector.id, connections);
      const connection =
        stored === undefined ? null : await connectionEntry(stored, deps, now);
      return {
        id: connector.id,
        source: "catalog" as const,
        orphaned: false,
        label: connector.label,
        description: connector.description,
        options: optionContracts(connector.options),
        auth,
        signsIn: connectorSignsIn(connector),
        isSetOnEachMachine: isSetOnEachMachine(connector),
        oauthStartable: auth.some(
          (method) => method.type === "oauth" && method.available,
        ),
        connection,
        machineOverrides: overrideCounts[connector.id] ?? 0,
      };
    }),
  );
  const fromProject = await Promise.all(
    projectConnectors.map(async (connector) => {
      const stored = projectConnectionFor(connector, connections);
      const connection =
        stored === undefined ? null : await connectionEntry(stored, deps, now);
      return projectConnectorEntry(connector, overrideCounts, connection);
    }),
  );
  return [...catalog, ...fromProject];
};
