import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type {
  ProjectSecretUsageContract,
  ProjectSecretUserContract,
} from "../contracts/project-secret-usage-contracts";
import { projectSecretNamesOf } from "../contracts/managed-connection-key-fields";
import type { ManagedConnectionRepo } from "./managed-connection-repo";

type ListProjectSecretUsagesDeps = {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: ManagedConnectionRepo;
};

/**
 * Every project secret name the project's key connections read, with the
 * connections reading it, sorted by name. A name with no secret behind it
 * (deleted or renamed) is listed too: its connections need it back. Requires
 * `secrets:read`.
 */
export const listProjectSecretUsages = async (
  input: { projectId: UuidV7 },
  deps: ListProjectSecretUsagesDeps,
): Promise<ProjectSecretUsageContract[]> => {
  await deps.userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "secrets:read",
  });
  const connections = await deps.managedConnectionRepo.listByProject(
    input.projectId,
  );
  const usages = new Map<string, ProjectSecretUserContract[]>();
  for (const connection of connections) {
    const { keyFields } = connection;
    if (keyFields === null) continue;
    for (const secretName of projectSecretNamesOf(keyFields)) {
      const users = usages.get(secretName) ?? [];
      users.push({
        kind: "connection",
        connectionId: connection.id,
        name: connection.name,
        label: connection.label,
        connectorId: connection.preset,
        url: connection.server.resource,
        fields: Object.entries(keyFields)
          .filter(([, reference]) => reference.project === secretName)
          .map(([field]) => field),
      });
      usages.set(secretName, users);
    }
  }
  return [...usages.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([secretName, usedBy]) => ({ secretName, usedBy }));
};
