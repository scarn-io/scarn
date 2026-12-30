import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import { ensureUsageAllowed } from "@scarn/core/billing/usage-meter/application/ensure-usage-allowed";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { runWithConcurrency } from "@scarn/core/lib/run-with-concurrency";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  loadStorePlan,
  meterStoreBytes,
  type StoreUsageMeteringDeps,
} from "@scarn/core/store/store-entry/application/store-usage-metering";
import {
  saveRunOutputToFilesInputSchema,
  type SavedRunOutputContract,
  type SaveRunOutputToFilesInput,
} from "../contracts/project-file-contracts";
import { projectFileToContract } from "./project-file-contract-mapper";
import type { FilesActor } from "../domain/files-actor";
import {
  assertFileSizeAllowed,
  assertMayWrite,
  FilesProjectFullError,
  FilesSourceExpiredError,
  inferKind,
  projectFileObjectKey,
  resolveContentType,
} from "../domain/project-file";
import { PROJECT_FILES_RUNS_ROOT } from "../contracts/project-file-path";
import { ProjectFileWrittenDomainEvent } from "../domain/project-file-written.domain-event";
import {
  requireFilesAccess,
  type FilesAccessDeps,
  type FilesWriter,
} from "./files-access";
import type { ProjectFileRepo } from "./project-file-repo";
import {
  actorMayOverwrite,
  deleteObjectsAfterCommit,
  requireObjectStore,
} from "./project-file-support";
import {
  resolveRunOutputSource,
  type RunOutputCopy,
  type RunOutputSource,
  type RunOutputSourceDeps,
} from "./run-output-source";

export type SaveRunOutputToFilesDeps = FilesAccessDeps &
  StoreUsageMeteringDeps &
  RunOutputSourceDeps & {
    projectFileRepo: Pick<
      ProjectFileRepo,
      "findByPath" | "usageByProject" | "upsertWrite"
    >;
    objectStore: ObjectStore | null;
    domainEventDispatcher: InMemoryDomainEventDispatcher;
    timeProvider: TimeProvider;
    logger?: Logger | undefined;
    dbExecutor?: DbExecutor | undefined;
  };

/** What writing copies needs: Save to Files without resolving a source. */
export type WriteRunOutputCopiesDeps = Omit<
  SaveRunOutputToFilesDeps,
  "artifactRepo" | "artifactBundleRepo"
>;

const COPY_CONCURRENCY = 8;

type PlannedCopy = RunOutputCopy & {
  fileId: UuidV7;
  existingBytes: number | null;
};

type CopiedObject = PlannedCopy & {
  objectKey: string;
  copiedBytes: number;
  copiedContentType: string | undefined;
};

/**
 * Checks every destination before anything is copied: the overwrite rule
 * and `ifRevision`, the size limit, the project's file cap and the org's
 * storage cap. Returns each copy with the file id it writes.
 */
const planCopies = async (
  actor: FilesActor,
  projectId: UuidV7,
  copies: readonly RunOutputCopy[],
  ifRevision: number | undefined,
  deps: WriteRunOutputCopiesDeps,
): Promise<PlannedCopy[]> => {
  const planned: PlannedCopy[] = [];
  for (const copy of copies) {
    assertFileSizeAllowed(copy.sizeBytes);
    const existing = await deps.projectFileRepo.findByPath(
      projectId,
      copy.path,
      deps.dbExecutor,
    );
    assertMayWrite(existing, {
      path: copy.path,
      overwrite: actorMayOverwrite(actor, copy.path),
      ifRevision,
    });
    planned.push({
      ...copy,
      fileId: existing?.id ?? createUuidV7(),
      existingBytes: existing?.sizeBytes ?? null,
    });
  }

  const plan = await loadStorePlan(
    projectId,
    deps.timeProvider.now(),
    deps,
    deps.dbExecutor,
  );
  const created = planned.filter((copy) => copy.existingBytes === null).length;
  const maxFiles = plan.limits.maxProjectFilesPerProject;
  if (created > 0 && maxFiles !== null) {
    const usage = await deps.projectFileRepo.usageByProject(
      projectId,
      deps.dbExecutor,
    );
    if (!plan.limits.allowsProjectFiles(usage.files, created)) {
      throw new FilesProjectFullError(usage.files, maxFiles);
    }
  }
  const addBytes = planned.reduce(
    (sum, copy) => sum + copy.sizeBytes - (copy.existingBytes ?? 0),
    0,
  );
  if (addBytes > 0) {
    const allowed = await ensureUsageAllowed(
      plan.orgId,
      "storage",
      { addBytes },
      {
        usageMeterRepo: deps.usageMeterRepo,
        timeProvider: deps.timeProvider,
        dbExecutor: deps.dbExecutor,
      },
    );
    if (!allowed.ok) {
      throw allowed.error;
    }
  }
  return planned;
};

const copyObjects = async (
  projectId: UuidV7,
  planned: readonly PlannedCopy[],
  objectStore: ObjectStore,
  deps: WriteRunOutputCopiesDeps,
): Promise<CopiedObject[]> => {
  const copied: CopiedObject[] = [];
  const attemptedKeys: string[] = [];
  try {
    await runWithConcurrency(planned, COPY_CONCURRENCY, async (copy) => {
      const objectKey = projectFileObjectKey(
        projectId,
        copy.fileId,
        createUuidV7(),
      );
      attemptedKeys.push(objectKey);
      const head = await objectStore.copyObject(
        copy.sourceObjectKey,
        objectKey,
      );
      if (!head) {
        throw new FilesSourceExpiredError(copy.sourceObjectKey);
      }
      assertFileSizeAllowed(head.sizeBytes);
      copied.push({
        ...copy,
        objectKey,
        copiedBytes: head.sizeBytes,
        copiedContentType: head.contentType,
      });
    });
  } catch (error) {
    await deleteObjectsAfterCommit(attemptedKeys, deps);
    throw error;
  }
  return copied.sort((a, b) => (a.path < b.path ? -1 : 1));
};

/**
 * Save to Files (ADR 0037): copies a run output — one artifact, or every
 * file of a bundle — into the project's Files under new object keys, so the
 * copies outlive the output's retention. Each file records the person as
 * `updatedByUserId` and the output's Task run as `updatedByTaskRunId`.
 *
 * All or nothing: every destination, the file cap and the storage cap are
 * checked before copying, the objects are copied, then one transaction
 * writes every file (checking the rules and caps again under lock), meters
 * the bytes and raises `project-file.written` per file. When any copy or the
 * transaction fails, the copies are deleted and no file changes. Replaced
 * files' objects are deleted after commit.
 */
export const saveRunOutputToFiles = async (
  actor: Extract<FilesActor, { kind: "user" }>,
  input: SaveRunOutputToFilesInput,
  deps: SaveRunOutputToFilesDeps,
): Promise<SavedRunOutputContract> => {
  const parsed = saveRunOutputToFilesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  if ((parsed.artifactId === undefined) === (parsed.bundleId === undefined)) {
    throw new CoreValidationError(
      "Pass exactly one of artifactId and bundleId",
    );
  }
  if (
    parsed.bundleId !== undefined &&
    parsed.ifRevision !== undefined &&
    parsed.ifRevision !== 0
  ) {
    throw new CoreValidationError(
      "A bundle saves many files, so its ifRevision may only be 0 (create-only)",
      undefined,
      { ifRevision: parsed.ifRevision },
    );
  }
  await requireFilesAccess(
    actor,
    projectId,
    PROJECT_FILES_RUNS_ROOT,
    "read",
    deps,
    deps.dbExecutor,
  );
  const source = await resolveRunOutputSource(
    projectId,
    parsed,
    parsed.destination,
    deps.timeProvider.now(),
    deps,
  );
  const [firstPath] = source.copies.map((copy) => copy.path);
  const writer = await requireFilesAccess(
    actor,
    projectId,
    firstPath ?? "/",
    "write",
    deps,
    deps.dbExecutor,
  );
  const { files } = await writeRunOutputCopies(
    actor,
    projectId,
    source,
    { ifRevision: parsed.ifRevision, writer },
    deps,
  );
  return { files };
};

/**
 * Copies `source`'s objects into `projectId`'s Files and writes the files,
 * all or nothing, recording them as `writer` wrote them from
 * `source.taskRunId`. Every destination, the file cap and the storage cap
 * are checked before copying, the objects are copied, then one transaction
 * writes every file (checking the rules and caps again under lock), meters
 * the bytes and raises `project-file.written` per file. When any copy or the
 * transaction fails, the copies are deleted and no file changes. Replaced
 * files' objects are deleted after commit; with `deferDeletes` (the write
 * runs inside the caller's transaction) they are returned in
 * `replacedObjectKeys` for the caller to delete once it commits.
 */
export const writeRunOutputCopies = async (
  actor: FilesActor,
  projectId: UuidV7,
  source: RunOutputSource,
  options: {
    ifRevision: number | undefined;
    writer: FilesWriter;
    deferDeletes?: boolean;
  },
  deps: WriteRunOutputCopiesDeps,
): Promise<SavedRunOutputContract & { replacedObjectKeys: string[] }> => {
  const objectStore = requireObjectStore(deps.objectStore);
  const planned = await planCopies(
    actor,
    projectId,
    source.copies,
    options.ifRevision,
    deps,
  );
  const copied = await copyObjects(projectId, planned, objectStore, deps);

  const db = deps.dbExecutor ?? getDb();
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const now = deps.timeProvider.now();
      const plan = await loadStorePlan(projectId, now, deps, tx);
      const results = [];
      for (const copy of copied) {
        const contentType = resolveContentType(
          copy.path,
          copy.contentType,
          copy.copiedContentType,
        );
        results.push(
          await deps.projectFileRepo.upsertWrite(tx, {
            projectId,
            path: copy.path,
            newFileId: copy.fileId,
            objectKey: copy.objectKey,
            sizeBytes: copy.copiedBytes,
            contentType,
            kind: inferKind(copy.path, contentType),
            overwrite: actorMayOverwrite(actor, copy.path),
            ifRevision: options.ifRevision,
            maxFiles: plan.limits.maxProjectFilesPerProject,
            updatedByUserId: options.writer.updatedByUserId,
            updatedByTaskRunId: source.taskRunId,
            now,
          }),
        );
      }
      const deltas = results.map(
        ({ file, replaced }) => file.sizeBytes - (replaced?.sizeBytes ?? 0),
      );
      await meterStoreBytes(
        plan,
        deltas.reduce((sum, delta) => sum + delta, 0),
        deps,
        tx,
      );
      await deps.domainEventDispatcher.publish(
        results.map(
          ({ file, replaced }, index) =>
            new ProjectFileWrittenDomainEvent(
              {
                orgId: plan.orgId,
                projectId,
                fileId: file.id,
                path: file.path,
                revision: file.revision,
                sizeBytes: file.sizeBytes,
                sizeDeltaBytes: deltas[index] ?? 0,
                contentType: file.contentType,
                created: replaced === null,
                updatedByUserId: file.updatedByUserId,
                updatedByTaskRunId: file.updatedByTaskRunId,
              },
              now,
            ),
        ),
        tx,
      );
      return results;
    });
  } catch (error) {
    await deleteObjectsAfterCommit(
      copied.map((copy) => copy.objectKey),
      deps,
    );
    throw error;
  }

  const replacedObjectKeys = outcome.flatMap(({ file, replaced }) =>
    replaced && replaced.objectKey !== file.objectKey
      ? [replaced.objectKey]
      : [],
  );
  const files = outcome.map(({ file }) => projectFileToContract(file));
  if (options.deferDeletes === true) {
    return { files, replacedObjectKeys };
  }
  await deleteObjectsAfterCommit(replacedObjectKeys, deps);
  return { files, replacedObjectKeys: [] };
};
