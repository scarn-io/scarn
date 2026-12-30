/** A `Repo.commit(sha)` step's commit doesn't exist on `origin`. */
export class CommitNotFoundError extends Error {
  readonly code = "SCARN_COMMIT_NOT_FOUND";

  constructor(readonly commit: string) {
    super(`Commit ${commit} was not found on origin.`);
    this.name = "Scarn.CommitNotFound";
  }
}
