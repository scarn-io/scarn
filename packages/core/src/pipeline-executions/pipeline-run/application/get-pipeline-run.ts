import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  getPipelineExecutionInputSchema,
  type GetPipelineExecutionInput,
  type PipelineExecutionContract,
} from "../contracts/pipeline-run-contracts";
import {
  projectPipelineRunsToContracts,
  type PipelineRunReadDeps,
} from "./pipeline-run-contract-mapper";
import type { PipelineRunSummaryReader } from "./pipeline-run-summary-reader";

type GetPipelineRunDeps = PipelineRunReadDeps & {
  userAuthz: UserAuthorizationService;
};

/**
 * Bump when the detail contract's shape or derivation changes, so tags
 * issued before the deploy stop matching.
 */
const VERSION_TAG_REVISION = "v1";

/** The run's contract, read and projected after its caller is authorized. */
const projectRun = async (
  id: UuidV7,
  deps: PipelineRunReadDeps,
  authorize: (projectId: UuidV7) => Promise<void>,
): Promise<Result<PipelineExecutionContract, ResourceNotFoundError>> => {
  const run = await deps.pipelineRunRepo.load(id, deps.dbExecutor);
  if (!run) {
    return Result.err(new ResourceNotFoundError("Pipeline run", id));
  }
  await authorize(run.projectId);
  const [contract] = await projectPipelineRunsToContracts([run], deps);
  return contract
    ? Result.ok(contract)
    : Result.err(new ResourceNotFoundError("Pipeline run", id));
};

const requireRead = (deps: GetPipelineRunDeps) => async (projectId: UuidV7) => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
    dbExecutor: deps.dbExecutor,
  });
};

/** A run with its visits, lane groups and lanes. */
export const getPipelineRun = async (
  input: GetPipelineExecutionInput,
  deps: GetPipelineRunDeps,
): Promise<Result<PipelineExecutionContract, ResourceNotFoundError>> =>
  await projectRun(
    getPipelineExecutionInputSchema.parse(input),
    deps,
    requireRead(deps),
  );

export type RevalidatedPipelineRun = {
  /** Changes whenever the run's detail contract can. */
  versionTag: string;
  /** Null when `isHeld` accepted `versionTag`: the caller already has it. */
  execution: PipelineExecutionContract | null;
};

/**
 * `getPipelineRun` for a poller holding an earlier read: one query versions
 * the run and finds its project, the caller is authorized as for the full
 * read, and the run is projected only when `isHeld` rejects the version tag.
 * The tag is taken before projecting, so a write in between makes the next
 * poll re-read rather than miss it.
 */
export const revalidatePipelineRun = async (
  input: GetPipelineExecutionInput,
  isHeld: (versionTag: string) => boolean,
  deps: GetPipelineRunDeps & {
    pipelineRunSummaryReader: Pick<PipelineRunSummaryReader, "loadVersion">;
  },
): Promise<Result<RevalidatedPipelineRun, ResourceNotFoundError>> => {
  const id = getPipelineExecutionInputSchema.parse(input);
  const version = await deps.pipelineRunSummaryReader.loadVersion(
    id,
    deps.dbExecutor,
  );
  if (!version) {
    return Result.err(new ResourceNotFoundError("Pipeline run", id));
  }
  await requireRead(deps)(version.projectId);
  const versionTag = `${VERSION_TAG_REVISION}-${version.digest}`;
  if (isHeld(versionTag)) {
    return Result.ok({ versionTag, execution: null });
  }
  const read = await projectRun(id, deps, () => Promise.resolve());
  return read.ok
    ? Result.ok({ versionTag, execution: read.value })
    : Result.err(read.error);
};
