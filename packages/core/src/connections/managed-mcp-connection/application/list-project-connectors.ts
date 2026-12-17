import {
  connectorSignsIn,
  isSetOnEachMachine,
  listConnectors,
  offeredSignInMethods,
  type Connector,
  type SignInMethod,
} from "@scarn/sdk/connectors";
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
import type { ManagedConnectionPresets } from "./managed-connection-preset";
import {
  managedConfidentialClientNotConfigured,
  type ManagedConfidentialClients,
} from "./managed-confidential-clients";
import type { ManagedConnectionRepo } from "./managed-connection-repo";

type ListProjectConnectorsDeps = ManagedConnectionContractMapperDeps & {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionPresets: ManagedConnectionPresets;
  managedConfidentialClients: Pick<ManagedConfidentialClients, "clientIdFor">;
  timeProvider: TimeProvider;
  machineRepo: Pick<MachineRepo, "countOverridesByProject">;
};

const methodContract = (
  connector: Connector,
  id: string,
  method: SignInMethod,
  presets: ManagedConnectionPresets,
  configuredClientIds: ReadonlyMap<string, string | null>,
): ProjectConnectorMethodContract => {
  const base = {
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
  };
  switch (method.type) {
    case "none":
    case "apiKey":
      return {
        ...base,
        available: true,
        unavailableReason: null,
        unavailableMessage: null,
      };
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
        return {
          ...base,
          available: true,
          unavailableReason: null,
          unavailableMessage: null,
        };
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

/** Each confidential preset's operator-set client ID, or null when unset. */
const confidentialClientIds = async (
  deps: Pick<
    ListProjectConnectorsDeps,
    "managedConnectionPresets" | "managedConfidentialClients"
  >,
): Promise<Map<string, string | null>> => {
  const ids = listConnectors().flatMap((connector) => {
    const resolved = deps.managedConnectionPresets.resolve(connector.id);
    return resolved.status === "ok" &&
      resolved.preset.clientRegistration === "confidential"
      ? [connector.id]
      : [];
  });
  return new Map(
    await Promise.all(
      ids.map(
        async (id) =>
          [id, await deps.managedConfidentialClients.clientIdFor(id)] as const,
      ),
    ),
  );
};

/**
 * The connection a connector's row shows: the one named after the
 * connector, else the first created from it.
 */
const connectionFor = (
  connectorId: string,
  connections: readonly ManagedConnectionEntity[],
): ManagedConnectionEntity | undefined =>
  connections.find(
    (connection) =>
      connection.preset === connectorId && connection.name === connectorId,
  ) ?? connections.find((connection) => connection.preset === connectorId);

/**
 * Every catalog connector as the project sees it: its options, the sign-in
 * methods it offers (an `apiKey` method is always available; `oauth` only
 * when the start route would accept it, which for a confidential preset
 * means the operator has set its client), and the project's connection made
 * from it, with a lapsed connect shown as expired. Requires membership.
 */
export const listProjectConnectors = async (
  input: { projectId: UuidV7 },
  deps: ListProjectConnectorsDeps,
): Promise<ProjectConnectorContract[]> => {
  await requireConnectionReader(deps.userAuthz, input.projectId);
  const [connections, overrideCounts, configuredClientIds] = await Promise.all([
    deps.managedConnectionRepo.listByProject(input.projectId),
    countProjectMachineOverrides(input.projectId, {
      machineRepo: deps.machineRepo,
    }),
    confidentialClientIds(deps),
  ]);
  const now = deps.timeProvider.now();
  return await Promise.all(
    listConnectors().map(async (connector) => {
      const methods = offeredSignInMethods(connector).map(([id, method]) =>
        methodContract(
          connector,
          id,
          method,
          deps.managedConnectionPresets,
          configuredClientIds,
        ),
      );
      const stored = connectionFor(connector.id, connections);
      let connection: ProjectConnectorConnectionContract | null = null;
      if (stored !== undefined) {
        const shown = await managedConnectionToContract(
          stored,
          deps,
          undefined,
          now,
        );
        connection = {
          id: shown.id,
          name: shown.name,
          state: shown.state,
          reasonCode: shown.reasonCode,
          method: stored.method,
          optionChoices: { ...stored.optionChoices },
          fields: stored.keyFields === null ? null : { ...stored.keyFields },
        };
      }
      return {
        id: connector.id,
        label: connector.label,
        description: connector.description,
        options: Object.entries(connector.options).map(([name, option]) => ({
          name,
          label: option.label,
          env: option.env ?? null,
          default: option.default,
          choices: { ...option.choices },
        })),
        methods,
        signsIn: connectorSignsIn(connector),
        isSetOnEachMachine: isSetOnEachMachine(connector),
        oauthStartable: methods.some(
          (method) => method.type === "oauth" && method.available,
        ),
        connection,
        machineOverrides: overrideCounts[connector.id] ?? 0,
      };
    }),
  );
};
