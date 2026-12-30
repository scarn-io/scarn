import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { ConcurrencyGroupEntity } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { ProjectEntity } from "@scarn/core/projects/project/domain/project-entity";
import { PROJECT_CHAT_CONFIG_SOURCE } from "../domain/chat-concurrency";
import type { ChatConfigLayer } from "../contracts/chat-config";
import {
  validateChatConfig,
  type ValidateChatConfigDeps,
} from "./validate-chat-config";

export type SaveProjectChatDefaultsDeps = ValidateChatConfigDeps & {
  projectRepo: Pick<ProjectRepo, "load" | "save">;
  concurrencyGroupRepo: Pick<
    ConcurrencyGroupRepo,
    "findByName" | "findNamedForShare" | "upsert" | "softDelete"
  >;
  timeProvider: TimeProvider;
};

/**
 * Writes the own-limit group of a chat config source (decision 7 of
 * `docs/plans/explicit-chats.md`): a `chat` row named `source` with the
 * source's own limit, restored when deleted; with no own limit it is soft
 * deleted, keeping its last limit for the Tasks still in it.
 */
export const syncChatConcurrencyGroup = async (
  { projectId, source }: { projectId: UuidV7; source: string },
  layer: ChatConfigLayer | null,
  now: Date,
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "upsert" | "softDelete">,
  tx: DbExecutor,
): Promise<void> => {
  const limit = layer?.concurrency?.limit ?? null;
  if (limit === null) {
    await concurrencyGroupRepo.softDelete(
      { projectId, kind: "chat", name: source },
      now,
      tx,
    );
    return;
  }
  await concurrencyGroupRepo.upsert(
    ConcurrencyGroupEntity.create({
      projectId,
      kind: "chat",
      name: source,
      per: "project",
      limit,
      now,
    }),
    tx,
  );
};

/**
 * Saves the project's chat defaults (null resets every field to the
 * built-in default) in `tx`: checks them (`validateChatConfig`, a 422 stores
 * nothing), share-locking a named group they join so a delete waits and
 * then sees the reference, writes them to the project and syncs the
 * project's `chat` concurrency group to their own limit. The caller has
 * checked the person may change the project's settings.
 */
export const saveProjectChatDefaults = async (
  {
    projectId,
    chatDefaults,
  }: {
    projectId: UuidV7;
    chatDefaults: ChatConfigLayer | null;
  },
  deps: SaveProjectChatDefaultsDeps,
  tx: DbExecutor,
): Promise<Result<ProjectEntity, ResourceNotFoundError>> => {
  const project = await deps.projectRepo.load(projectId, tx);
  if (!project) {
    return Result.err(new ResourceNotFoundError("Project", projectId));
  }
  const group = chatDefaults?.concurrency?.group ?? null;
  if (group !== null) {
    await deps.concurrencyGroupRepo.findNamedForShare(
      { projectId, names: [group] },
      tx,
    );
  }
  await validateChatConfig({ projectId, config: chatDefaults ?? {} }, deps, tx);
  const now = deps.timeProvider.now();
  const saved = await deps.projectRepo.save(
    project.withChatDefaults(chatDefaults, now),
    tx,
  );
  await syncChatConcurrencyGroup(
    { projectId, source: PROJECT_CHAT_CONFIG_SOURCE },
    chatDefaults,
    now,
    deps.concurrencyGroupRepo,
    tx,
  );
  return Result.ok(saved);
};
