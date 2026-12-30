import type {
  DomainEventHandler,
  DomainEventHandlerContext,
} from "@scarn/core/lib/domain-events/domain-event";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectSecretRemovedDomainEvent } from "@scarn/core/secrets/secret/domain/project-secret-removed.domain-event";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import { keyFieldsReadProjectSecret } from "../contracts/managed-connection-key-fields";
import { managedConnectionVersionConflict } from "./managed-connection-access";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import type { ManagedConnectionRepo } from "./managed-connection-repo";

export type RequireReconnectOnProjectSecretRemovedDeps = {
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionEventRepo: ManagedConnectionEventRepo;
  timeProvider: TimeProvider;
};

/**
 * Reacts to {@link ProjectSecretRemovedDomainEvent}: every `ready` key
 * connection of the project with a field reading the removed name moves to
 * `reconnect_required` with `secret_missing`, in the transaction that removed
 * the secret. The generation stays: the launches pinned to it lose authority
 * because the connection no longer serves. Recreating the secret doesn't
 * restore it; the connection is saved again, which bumps the generation.
 */
export class RequireReconnectOnProjectSecretRemoved implements DomainEventHandler<ProjectSecretRemovedDomainEvent> {
  constructor(
    private readonly deps: RequireReconnectOnProjectSecretRemovedDeps,
  ) {}

  async handle(
    event: ProjectSecretRemovedDomainEvent,
    context: DomainEventHandlerContext,
  ): Promise<void> {
    const { projectId, name, actorUserId } = event.payload;
    const affected = (
      await this.deps.managedConnectionRepo.listByProject(projectId, context.tx)
    ).filter(
      (connection) =>
        connection.state === "ready" &&
        connection.keyFields !== null &&
        keyFieldsReadProjectSecret(connection.keyFields, name),
    );
    for (const { id } of affected) {
      const connection = await this.deps.managedConnectionRepo.loadForUpdate(
        projectId,
        id,
        context.tx,
      );
      if (
        connection?.state !== "ready" ||
        connection.keyFields === null ||
        !keyFieldsReadProjectSecret(connection.keyFields, name)
      ) {
        continue;
      }
      const now = this.deps.timeProvider.now();
      const next = connection.requireReconnect("secret_missing", now);
      if (
        !(await this.deps.managedConnectionRepo.saveIfVersion(
          next,
          connection.version,
          context.tx,
        ))
      ) {
        throw managedConnectionVersionConflict();
      }
      await this.deps.managedConnectionEventRepo.append(
        createManagedConnectionEvent({
          projectId,
          connectionId: next.id,
          actorUserId,
          type: "reconnect_required",
          generation: next.generation,
          reasonCode: "secret_missing",
          createdAt: now,
        }),
        context.tx,
      );
    }
  }
}
