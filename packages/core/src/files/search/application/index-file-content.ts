import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type {
  DomainEventHandler,
  DomainEventHandlerContext,
} from "@scarn/core/lib/domain-events/domain-event";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectFileRepo } from "../../project-file/application/project-file-repo";
import type { ProjectFileWrittenDomainEvent } from "../../project-file/domain/project-file-written.domain-event";
import {
  FILE_CONTENT_INDEX_TOPIC,
  type FileContentIndexRequest,
  type FileContentIndexResult,
} from "../contracts/file-content-index-stored";
import { indexableText, isIndexableFile } from "../domain/file-content";
import type { FileContentIndexRepo } from "./file-content-index-repo";

export type RequestFileContentIndexDeps = {
  outbox: Pick<Outbox, "enqueue">;
  fileContentIndexRepo: Pick<FileContentIndexRepo, "remove">;
};

/**
 * Keeps content search current on `project-file.written`, inside the
 * writing transaction: a text file's new revision is queued for indexing on
 * the outbox (the bytes are read after commit), and a file that is no
 * longer text, or is now too large, loses its indexed text at once. Moves
 * need nothing, as the index is keyed by file id; deletes cascade.
 */
export class RequestFileContentIndexOnFileWritten implements DomainEventHandler<ProjectFileWrittenDomainEvent> {
  constructor(private readonly deps: RequestFileContentIndexDeps) {}

  async handle(
    event: ProjectFileWrittenDomainEvent,
    context: DomainEventHandlerContext,
  ): Promise<void> {
    const { projectId, fileId, revision } = event.payload;
    if (!isIndexableFile(event.payload)) {
      await this.deps.fileContentIndexRepo.remove(fileId, context.tx);
      return;
    }
    const request: FileContentIndexRequest = { projectId, fileId, revision };
    await this.deps.outbox.enqueue(context.tx, {
      topic: FILE_CONTENT_INDEX_TOPIC,
      dedupeKey: `${fileId}:${String(revision)}`,
      projectId,
      payload: request,
    });
  }
}

export type IndexFileContentDeps = {
  projectFileRepo: Pick<ProjectFileRepo, "findById">;
  fileContentIndexRepo: FileContentIndexRepo;
  objectStore: ObjectStore | null;
  timeProvider: TimeProvider;
};

/**
 * Indexes one revision of a project file's content. Does nothing when the
 * file is gone or has moved on to another revision (that revision's own
 * request indexes it), so requests may run late, twice or out of order.
 */
export const indexFileContent = async (
  request: FileContentIndexRequest,
  deps: IndexFileContentDeps,
): Promise<FileContentIndexResult> => {
  const file = await deps.projectFileRepo.findById(
    request.projectId,
    request.fileId,
  );
  if (!file || file.revision !== request.revision || !deps.objectStore) {
    return { outcome: "skipped" };
  }
  if (!isIndexableFile(file)) {
    await deps.fileContentIndexRepo.remove(file.id);
    return { outcome: "cleared" };
  }
  const object = await deps.objectStore.getObject(file.objectKey);
  if (!object) {
    return { outcome: "skipped" };
  }
  const content = indexableText(object.body);
  if (content === null) {
    await deps.fileContentIndexRepo.remove(file.id);
    return { outcome: "cleared" };
  }
  const saved = await deps.fileContentIndexRepo.save({
    projectId: file.projectId,
    fileId: file.id,
    revision: file.revision,
    content,
    indexedAt: deps.timeProvider.now(),
  });
  return { outcome: saved ? "indexed" : "skipped" };
};
