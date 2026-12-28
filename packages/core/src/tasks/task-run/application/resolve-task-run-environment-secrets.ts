import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  InvariantViolationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import { inlineConfigFieldsFromTaskExecutionConfig } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-contract-mapper";
import { revealProjectSecrets } from "@scarn/core/secrets/secret/application/reveal-project-secrets";
import type { SecretCipher } from "@scarn/core/secrets/secret/application/secret-cipher";
import type { SecretRepo } from "@scarn/core/secrets/secret/application/secret-repo";
import type { SecretDeliveryRepo } from "@scarn/core/secrets/secret-delivery/application/secret-delivery-repo";
import { createSecretDelivery } from "@scarn/core/secrets/secret-delivery/domain/secret-delivery";
import { ProjectSecretEntity } from "@scarn/core/secrets/secret/domain/secret-entity";
import { projectSecretOwner } from "@scarn/core/secrets/secret/domain/secret-owner";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  getTaskRunInputSchema,
  type GetTaskRunInput,
} from "../contracts/task-run-contracts";
import {
  resolveTaskRunEnvironmentInputSchema,
  type ResolveTaskRunEnvironmentInput,
  type TaskRunEnvironmentContract,
} from "../contracts/task-run-environment-contracts";
import { SecretNotReferencedError } from "../domain/secret-not-referenced-error";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskRunRepo } from "./task-run-repo";
import { assertClaimOwnership } from "./task-run-claim-helpers";

type EnvVars =
  | readonly { source: string; secretName?: string | undefined }[]
  | null
  | undefined;

const secretNamesOf = (vars: EnvVars): Set<string> =>
  new Set(
    (vars ?? []).flatMap((entry) =>
      entry.source === "secret" && entry.secretName !== undefined
        ? [entry.secretName]
        : [],
    ),
  );

type ReferencedSecretDeps = {
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load">;
  environmentRepo: Pick<EnvironmentRepo, "findVersionById">;
};

type McpServers = Readonly<
  Record<string, { auth?: unknown; workerVars?: EnvVars }>
> | null;

/**
 * The `secret` worker vars of the step's MCP servers. A server with `auth`
 * is authenticated by its connection and reads none.
 */
const mcpSecretNamesOf = (servers: McpServers): Set<string> =>
  new Set(
    Object.values(servers ?? {}).flatMap((server) =>
      server.auth === undefined ? [...secretNamesOf(server.workerVars)] : [],
    ),
  );

/**
 * The project secret names the run's step references: the `secret` vars of
 * its inline environment, or of the named environment version pinned on the
 * run when its worker context was built, and the `secret` worker vars of its
 * MCP servers. The repo default, and a named environment not yet pinned,
 * reference none of their own.
 */
const loadEnvironmentSecretNames = async (
  task: TaskRunEntity,
  { taskExecutionConfigRepo, environmentRepo }: ReferencedSecretDeps,
  tx: DbExecutor,
): Promise<Set<string>> => {
  const config = task.taskExecutionConfigId
    ? await taskExecutionConfigRepo.load(task.taskExecutionConfigId, tx)
    : null;
  const { environment, opencodeMcpJson } =
    inlineConfigFieldsFromTaskExecutionConfig(config);
  const names = await loadOwnEnvironmentSecretNames(
    task,
    environment,
    environmentRepo,
    tx,
  );
  for (const name of mcpSecretNamesOf(opencodeMcpJson)) names.add(name);
  return names;
};

const loadOwnEnvironmentSecretNames = async (
  task: TaskRunEntity,
  environment: ReturnType<
    typeof inlineConfigFieldsFromTaskExecutionConfig
  >["environment"],
  environmentRepo: ReferencedSecretDeps["environmentRepo"],
  tx: DbExecutor,
): Promise<Set<string>> => {
  if (environment === null) return new Set();
  if (environment.kind === "inline") return secretNamesOf(environment.envJson);
  if (task.environmentVersionId === null) return new Set();
  const pinned = await environmentRepo.findVersionById(
    task.environmentVersionId,
    tx,
  );
  return pinned &&
    pinned.environment.name === environment.name &&
    pinned.environment.projectId === task.projectId
    ? secretNamesOf(pinned.version.content.vars)
    : new Set();
};

type SortedSecrets = {
  deliver: ProjectSecretEntity[];
  missing: string[];
  withheld: TaskRunEnvironmentContract["withheld"];
};

/**
 * Sorts the referenced names, in request order, into the project secrets to
 * deliver, the names the project has no secret for, and the secrets withheld:
 * `not_sendable` unless marked `sendToWorkers`, else `permission` unless the
 * caller holds `secret-values:read`. The permission is checked once, and only
 * when some secret is sendable.
 */
const sortRequestedSecrets = async (
  projectId: UuidV7,
  names: readonly string[],
  {
    userAuthz,
    secretRepo,
  }: { userAuthz: UserAuthorizationService; secretRepo: SecretRepo },
  tx: DbExecutor,
): Promise<SortedSecrets> => {
  const saved = await secretRepo.listByOwner(
    projectSecretOwner(projectId),
    { kind: "project_secret" },
    tx,
  );
  const byName = new Map(
    saved.flatMap((secret) =>
      secret instanceof ProjectSecretEntity ? [[secret.name, secret]] : [],
    ),
  );
  const found = names.flatMap((name) => byName.get(name) ?? []);
  const canReadValues =
    found.some((secret) => secret.sendToWorkers) &&
    (await userAuthz.hasProjectPermission({
      projectId,
      permission: "secret-values:read",
      dbExecutor: tx,
    }));

  const sorted: SortedSecrets = { deliver: [], missing: [], withheld: [] };
  for (const name of names) {
    const secret = byName.get(name);
    if (secret === undefined) {
      sorted.missing.push(name);
    } else if (!secret.sendToWorkers) {
      sorted.withheld.push({ name, reason: "not_sendable" });
    } else if (!canReadValues) {
      sorted.withheld.push({ name, reason: "permission" });
    } else {
      sorted.deliver.push(secret);
    }
  }
  return sorted;
};

const recordDeliveries = async (
  task: TaskRunEntity,
  delivered: readonly ProjectSecretEntity[],
  {
    secretDeliveryRepo,
    timeProvider,
    tx,
  }: {
    secretDeliveryRepo: SecretDeliveryRepo;
    timeProvider: TimeProvider;
    tx: DbExecutor;
  },
): Promise<void> => {
  if (delivered.length === 0) return;
  const userId = task.claimedByUserId;
  if (userId === null) {
    throw new InvariantViolationError(
      `Task run ${task.id} delivered secrets without a claiming user`,
    );
  }
  const deliveredAt = timeProvider.now();
  await secretDeliveryRepo.record(
    delivered.map((secret) =>
      createSecretDelivery({
        projectId: task.projectId,
        secretId: secret.id,
        secretName: secret.name,
        taskRunId: task.id,
        userId,
        machineId: task.claimedByMachineId,
        deliveredAt,
      }),
    ),
    tx,
  );
};

/**
 * Gives the worker holding a Task's claim the values of the named project
 * secrets, from the Task's own project only, and lists the names that
 * project doesn't have and those it withholds. Requires the claim and
 * `executions:write`. Only the secrets the run's environment or its step's
 * MCP servers reference may be asked for; any other name fails the whole
 * request with `SECRET_NOT_REFERENCED` (ADR 0007). A secret is delivered
 * only when marked `sendToWorkers` and the claiming user holds
 * `secret-values:read`; otherwise it is withheld, without failing the
 * request, and not marked used. Each delivered secret is recorded in the
 * same transaction, with the claim's user and machine.
 */
export const resolveTaskRunEnvironmentSecrets = async (
  taskIdInput: GetTaskRunInput,
  input: ResolveTaskRunEnvironmentInput,
  {
    userAuthz,
    taskRunRepo,
    taskExecutionConfigRepo,
    environmentRepo,
    secretRepo,
    secretDeliveryRepo,
    secretCipher,
    timeProvider,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    taskRunRepo: TaskRunRepo;
    taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load">;
    environmentRepo: Pick<EnvironmentRepo, "findVersionById">;
    secretRepo: SecretRepo;
    secretDeliveryRepo: SecretDeliveryRepo;
    secretCipher: SecretCipher;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<TaskRunEnvironmentContract, ResourceNotFoundError>> => {
  const taskRunId = getTaskRunInputSchema.parse(taskIdInput);
  const { claimToken, secretNames } =
    resolveTaskRunEnvironmentInputSchema.parse(input);
  const db = dbExecutor ?? getDb();

  return await db.transaction(async (tx) => {
    const task = await taskRunRepo.load(taskRunId, tx);
    if (!task) {
      return Result.err(new ResourceNotFoundError("Task", taskRunId));
    }
    await userAuthz.requireProjectPermission({
      projectId: task.projectId,
      permission: "executions:write",
    });
    assertClaimOwnership(task, claimToken, timeProvider.now());

    const referenced = await loadEnvironmentSecretNames(
      task,
      { taskExecutionConfigRepo, environmentRepo },
      tx,
    );
    const rejected = secretNames.filter((name) => !referenced.has(name));
    if (rejected.length > 0) {
      throw new SecretNotReferencedError(rejected, [...referenced]);
    }

    const { deliver, missing, withheld } = await sortRequestedSecrets(
      task.projectId,
      secretNames,
      { userAuthz, secretRepo },
      tx,
    );
    const values = await revealProjectSecrets(deliver, {
      secretRepo,
      secretCipher,
      timeProvider,
      dbExecutor: tx,
    });
    await recordDeliveries(task, deliver, {
      secretDeliveryRepo,
      timeProvider,
      tx,
    });

    return Result.ok({
      secrets: Object.fromEntries(
        [...values].map(([name, value]) => [name, { value, expiresAt: null }]),
      ),
      missing,
      withheld,
    });
  });
};
