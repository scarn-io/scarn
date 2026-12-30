import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  requireFilesAccess,
  type FilesAccessDeps,
} from "../../project-file/application/files-access";
import { projectFileToContract } from "../../project-file/application/project-file-contract-mapper";
import type { FilesActor } from "../../project-file/domain/files-actor";
import { PROJECT_FILES_RUNS_ROOT } from "../../project-file/contracts/project-file-path";
import { RUN_OUTPUTS_OTHER } from "../../run-outputs/contracts/run-outputs-contracts";
import {
  isRunOutputExpired,
  runOutputDisplayPath,
  runOutputExpiresAt,
  runShortId,
} from "../../run-outputs/domain/run-output";
import {
  FILES_SEARCH_DEFAULT_LIMIT,
  searchProjectFilesInputSchema,
  type FilesSearchCursor,
  type FilesSearchHitContract,
  type FilesSearchPageContract,
  type FilesSearchScope,
  type RunOutputLocation,
  type SearchProjectFilesInput,
} from "../contracts/files-search-contracts";
import type { FilesSearchRepo, RunOutputSearchHit } from "./files-search-repo";

export type SearchProjectFilesDeps = FilesAccessDeps & {
  filesSearchRepo: FilesSearchRepo;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

const PATH_MATCH = { in: "path" } as const;

const outputFolder = (relativeStorePath: string): string => {
  const slash = relativeStorePath.lastIndexOf("/");
  return slash === -1 ? "/" : `/${relativeStorePath.slice(0, slash)}`;
};

const outputLocation = (hit: RunOutputSearchHit): RunOutputLocation => {
  const folder = outputFolder(hit.relativeStorePath);
  return hit.place.kind === "step"
    ? {
        pipelineGraphId: hit.place.pipelineGraphId,
        pipelineRunId: hit.place.pipelineRunId,
        nodeKey: hit.place.nodeKey,
        folder,
      }
    : {
        pipelineGraphId: RUN_OUTPUTS_OTHER,
        taskId: hit.place.taskId,
        taskRunId: hit.place.taskRunId,
        folder,
      };
};

const runOutputHitToContract = (
  hit: RunOutputSearchHit,
  now: Date,
): FilesSearchHitContract => {
  const { place } = hit;
  const runStartedAt = place.runStartedAt.toISOString();
  return {
    area: "runs",
    type: "output",
    name: hit.relativeStorePath.slice(
      hit.relativeStorePath.lastIndexOf("/") + 1,
    ),
    path: `/${hit.relativeStorePath}`,
    artifactId: hit.artifactId,
    taskRunId: hit.taskRunId,
    relativeStorePath: hit.relativeStorePath,
    sizeBytes: hit.sizeBytes,
    contentType: hit.contentType,
    kind: hit.kind,
    createdAt: hit.createdAt.toISOString(),
    updatedAt: hit.createdAt.toISOString(),
    expiresAt: runOutputExpiresAt(hit.createdAt).toISOString(),
    expired: isRunOutputExpired(hit, now),
    bundle: hit.bundle,
    runsPath: runOutputDisplayPath(place, hit.relativeStorePath),
    place:
      place.kind === "step"
        ? {
            kind: "step",
            pipelineName: place.pipelineName,
            runStartedAt,
            runShortId: runShortId(place.pipelineRunId),
            nodeKey: place.nodeKey,
          }
        : {
            kind: "other",
            taskName: place.taskName,
            runStartedAt,
            runShortId: runShortId(place.taskRunId),
          },
    location: outputLocation(hit),
    match: PATH_MATCH,
  };
};

const includesFiles = (scope: FilesSearchScope) => scope !== "runs";
const includesRuns = (scope: FilesSearchScope) => scope !== "files";

type SearchArea = {
  projectId: UuidV7;
  q: string;
  limit: number;
  deps: SearchProjectFilesDeps;
};

const searchFiles = async (
  { projectId, q, limit, deps }: SearchArea,
  afterPath: string | undefined,
): Promise<{ hits: FilesSearchHitContract[]; more: boolean }> => {
  const files = await deps.filesSearchRepo.searchFiles(
    projectId,
    q,
    { afterPath, limit: limit + 1 },
    deps.dbExecutor,
  );
  return {
    hits: files.slice(0, limit).map((file) => ({
      area: "files",
      type: "file",
      ...projectFileToContract(file),
      match: PATH_MATCH,
    })),
    more: files.length > limit,
  };
};

const searchContent = async (
  { projectId, q, limit, deps }: SearchArea,
  afterPath: string | undefined,
): Promise<{ hits: FilesSearchHitContract[]; more: boolean }> => {
  const found = await deps.filesSearchRepo.searchContent(
    projectId,
    q,
    { afterPath, limit: limit + 1 },
    deps.dbExecutor,
  );
  return {
    hits: found.slice(0, limit).map(({ file, snippet }) => ({
      area: "files",
      type: "file",
      ...projectFileToContract(file),
      match: { in: "content", snippet },
    })),
    more: found.length > limit,
  };
};

const searchRuns = async (
  { projectId, q, limit, deps }: SearchArea,
  after: Extract<FilesSearchCursor, { area: "runs" }> | undefined,
): Promise<{ hits: FilesSearchHitContract[]; more: boolean }> => {
  const outputs = await deps.filesSearchRepo.searchRunOutputs(
    projectId,
    q,
    {
      after:
        after?.createdAt === undefined || after.id === undefined
          ? undefined
          : { createdAt: new Date(after.createdAt), id: after.id },
      limit: limit + 1,
    },
    deps.dbExecutor,
  );
  const now = deps.timeProvider.now();
  return {
    hits: outputs
      .slice(0, limit)
      .map((output) => runOutputHitToContract(output, now)),
    more: outputs.length > limit,
  };
};

const runsCursor = (
  hit: FilesSearchHitContract | undefined,
): FilesSearchCursor =>
  hit?.area === "runs"
    ? { area: "runs", createdAt: hit.createdAt, id: hit.artifactId }
    : { area: "runs" };

const filesCursor = (
  area: "files" | "content",
  hit: FilesSearchHitContract | undefined,
): FilesSearchCursor | null =>
  hit?.area === "files" ? { area, path: hit.path } : null;

/**
 * Name, path and content search across a project's Files (`scope:
 * "files"`), its `/runs` (`"runs"`) or both (`"all"`, the default). A hit is
 * a project file or a run output whose path contains `q`, ignoring case, or
 * a project file whose indexed text holds every word of `q` (as word
 * prefixes). Path matches among project files come first, by path; then
 * content matches not already found by path, by path, each with a snippet;
 * then run outputs, newest first, each with its full path under `/runs`
 * and the ids that address its folder there. Run output content isn't
 * searched. Deleted outputs are left out; expired ones are found with
 * `expired: true`, as in the listing. Needs read access to each area
 * searched.
 */
export const searchProjectFiles = async (
  actor: FilesActor,
  input: SearchProjectFilesInput,
  deps: SearchProjectFilesDeps,
): Promise<FilesSearchPageContract> => {
  const parsed = searchProjectFilesInputSchema.parse(input);
  const projectId = parseUuidV7(parsed.projectId);
  const { scope, after } = parsed;
  for (const [included, path] of [
    [includesFiles(scope), "/"],
    [includesRuns(scope), PROJECT_FILES_RUNS_ROOT],
  ] as const) {
    if (included) {
      await requireFilesAccess(
        actor,
        projectId,
        path,
        "read",
        deps,
        deps.dbExecutor,
      );
    }
  }
  const limit = parsed.limit ?? FILES_SEARCH_DEFAULT_LIMIT;
  const area: SearchArea = { projectId, q: parsed.q, limit, deps };
  const items: FilesSearchHitContract[] = [];

  if (includesFiles(scope) && (after === undefined || after.area === "files")) {
    const files = await searchFiles(area, after?.path);
    items.push(...files.hits);
    if (files.more) {
      return { items, nextAfter: filesCursor("files", items.at(-1)) };
    }
  }

  if (includesFiles(scope) && after?.area !== "runs") {
    if (items.length === limit) {
      return { items, nextAfter: { area: "content" } };
    }
    const content = await searchContent(
      { ...area, limit: limit - items.length },
      after?.area === "content" ? after.path : undefined,
    );
    items.push(...content.hits);
    if (content.more) {
      return { items, nextAfter: filesCursor("content", items.at(-1)) };
    }
  }

  if (!includesRuns(scope)) {
    return { items, nextAfter: null };
  }
  if (items.length === limit) {
    return { items, nextAfter: { area: "runs" } };
  }
  const runs = await searchRuns(
    { ...area, limit: limit - items.length },
    after?.area === "runs" ? after : undefined,
  );
  items.push(...runs.hits);
  return {
    items,
    nextAfter: runs.more ? runsCursor(items.at(-1)) : null,
  };
};
