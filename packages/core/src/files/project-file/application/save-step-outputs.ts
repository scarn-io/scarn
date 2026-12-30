import type { ArtifactRepo } from "@scarn/core/tasks/task-artifact/application/artifact-repo";
import type { SavedRunOutputContract } from "../contracts/project-file-contracts";
import type { FilesActor } from "../domain/files-actor";
import type { ProjectFilePath } from "../contracts/project-file-path";
import { saveOutputsPath } from "../domain/save-outputs";
import { type SaveOutputsRule } from "../contracts/save-outputs-rules";
import { requireFilesAccess } from "./files-access";
import type { RunOutputCopy } from "./run-output-source";
import {
  writeRunOutputCopies,
  type WriteRunOutputCopiesDeps,
} from "./save-run-output-to-files";

export type SaveStepOutputsDeps = WriteRunOutputCopiesDeps & {
  artifactRepo: Pick<ArtifactRepo, "listByTask">;
};

/**
 * The copies `rules` make of a run's stored outputs: each output goes to
 * the first rule that matches it, and a path two outputs map to keeps the
 * first.
 */
const plannedCopies = (
  rules: readonly SaveOutputsRule[],
  artifacts: Awaited<ReturnType<ArtifactRepo["listByTask"]>>,
): Map<ProjectFilePath, RunOutputCopy> => {
  const copies = new Map<ProjectFilePath, RunOutputCopy>();
  for (const artifact of artifacts) {
    if (artifact.objectKey === null) continue;
    for (const rule of rules) {
      const path = saveOutputsPath(rule, artifact.relativeStorePath);
      if (path === null) continue;
      if (!copies.has(path)) {
        copies.set(path, {
          path,
          sourceObjectKey: artifact.objectKey,
          sizeBytes: artifact.sizeBytes ?? 0,
          contentType: artifact.contentType,
        });
      }
      break;
    }
  }
  return copies;
};

/**
 * `Features.files.saveOutputs` (ADR 0037): copies the outputs a succeeded
 * run recorded that match its step's `rules` into the project's Files, as
 * the run (`actor`), within `deps.dbExecutor`, the completion's
 * transaction. Each `to` needs the step's files write grant and the
 * claiming user's `files:write`; an existing file is replaced only when the
 * grant has `overwrite`. All or nothing, like Save to Files. Returns the
 * files written and the replaced objects to delete once the transaction
 * commits. Throws the files error that stopped it.
 */
export const saveStepOutputs = async (
  actor: Extract<FilesActor, { kind: "taskRun" }>,
  rules: readonly SaveOutputsRule[],
  deps: SaveStepOutputsDeps,
): Promise<SavedRunOutputContract & { replacedObjectKeys: string[] }> => {
  if (rules.length === 0) {
    return { files: [], replacedObjectKeys: [] };
  }
  let writer = null;
  for (const rule of rules) {
    writer = await requireFilesAccess(
      actor,
      actor.projectId,
      rule.to,
      "write",
      deps,
      deps.dbExecutor,
    );
  }
  const artifacts = await deps.artifactRepo.listByTask(
    actor.taskRunId,
    deps.dbExecutor,
  );
  const copies = [...plannedCopies(rules, artifacts).values()].sort((a, b) =>
    a.path < b.path ? -1 : 1,
  );
  if (writer === null || copies.length === 0) {
    return { files: [], replacedObjectKeys: [] };
  }
  return await writeRunOutputCopies(
    actor,
    actor.projectId,
    { taskRunId: actor.taskRunId, copies },
    { ifRevision: undefined, writer, deferDeletes: true },
    deps,
  );
};
