import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { StartManagedConnectionFromPresetInput } from "../contracts/managed-connection-contracts";
import type { ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import {
  confidentialClientKey,
  managedConnectionDefinitionOf,
  type ManagedConnectionPresets,
} from "./managed-connection-preset";
import { requireConnectionWriter } from "./managed-connection-access";
import {
  managedConfidentialClientNotConfigured,
  type ManagedConfidentialClients,
} from "./managed-confidential-clients";
import type {
  ManagedOAuthStartBinding,
  StartManagedOAuthResponse,
} from "./open-managed-oauth-attempt";
import {
  startManagedConnection,
  type StartManagedConnectionDeps,
} from "./start-managed-connection";
import {
  startProjectConnectorConnection,
  type ProjectConnectorOAuthDeps,
} from "./start-project-connector-connection";

type StartManagedConnectionFromPresetDeps = StartManagedConnectionDeps &
  ProjectConnectorOAuthDeps & {
    managedConnectionPresets: ManagedConnectionPresets;
    managedConfidentialClients: Pick<ManagedConfidentialClients, "clientIdFor">;
  };

/**
 * Starts connecting the project to preset `preset`'s server, as connection
 * `name` (the preset key when omitted), for `choices` of the connector's
 * options (defaults for the rest); the server's URL and issuer are resolved
 * from them. An unknown preset is `MANAGED_CONNECTION_PRESET_UNKNOWN`
 * (422), a choice the connector doesn't list is
 * `MANAGED_CONNECTION_OPTION_INVALID` (422), and a preset OAuth can't be
 * started from (not offered yet, a confidential client, or no verified
 * issuer for the choice) is `MANAGED_CONNECTION_PRESET_UNAVAILABLE` (422),
 * and a confidential preset whose client Scarn's operator hasn't set is
 * `MANAGED_CONNECTION_CLIENT_NOT_CONFIGURED` (409), before anything is
 * discovered;
 * name and MCP URL collisions are {@link startManagedConnection}'s.
 * A `preset` that isn't a catalog connector names the project's connector
 * with that id instead (ADR 0041): see
 * {@link startProjectConnectorConnection}.
 * Requires `secrets:write`, checked before the preset so a reader can't
 * probe the catalog through this route.
 */
export const startManagedConnectionFromPreset = async <
  B extends ManagedOAuthStartBinding,
>(
  input: StartManagedConnectionFromPresetInput & {
    projectId: UuidV7;
    binding: B;
    choices?: ManagedConnectionOptionChoices | undefined;
  },
  deps: StartManagedConnectionFromPresetDeps,
): Promise<StartManagedOAuthResponse<B>> => {
  await requireConnectionWriter(deps.userAuthz, input.projectId);
  const resolved = deps.managedConnectionPresets.resolve(
    input.preset,
    input.choices ?? {},
  );
  switch (resolved.status) {
    case "unknown": {
      const started = await startProjectConnectorConnection(
        {
          projectId: input.projectId,
          connectorId: input.preset,
          name: input.name,
          choices: input.choices,
          binding: input.binding,
        },
        deps,
      );
      if (started === null) {
        throw new CoreValidationError(
          `Unknown connection preset "${input.preset}"`,
          "MANAGED_CONNECTION_PRESET_UNKNOWN",
        );
      }
      return started;
    }
    case "invalid_choice":
      throw new CoreValidationError(
        resolved.message,
        "MANAGED_CONNECTION_OPTION_INVALID",
      );
    case "unavailable":
      throw new CoreValidationError(
        resolved.message,
        "MANAGED_CONNECTION_PRESET_UNAVAILABLE",
      );
    case "ok":
      break;
  }
  if (
    resolved.preset.clientRegistration === "confidential" &&
    (await deps.managedConfidentialClients.clientIdFor(
      confidentialClientKey(input.preset, resolved.preset),
    )) === null
  ) {
    throw managedConfidentialClientNotConfigured(resolved.preset.label);
  }
  return await startManagedConnection(
    {
      projectId: input.projectId,
      definition: managedConnectionDefinitionOf(
        input.preset,
        resolved.preset,
        input.name ?? input.preset,
        resolved.optionChoices,
      ),
      binding: input.binding,
    },
    deps,
  );
};
