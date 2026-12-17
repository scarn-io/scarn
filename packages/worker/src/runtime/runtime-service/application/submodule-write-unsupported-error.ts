/** The issue tracking submodule writes under the `project` credential source. */
export const SUBMODULE_WRITE_FOLLOW_UP_URL =
  "https://github.com/scarn-io/scarn-platform/issues/292";

/**
 * A submodule branch can't be pushed with the project's GitHub App: its
 * write token covers only the project's own repo. Thrown before any push is
 * attempted, so the step's `onPushFailure` applies as for any push failure.
 */
export class SubmoduleWriteUnsupportedError extends Error {
  readonly submodulePath: string;

  constructor(submodulePath: string) {
    super(
      `Submodule "${submodulePath}" was not pushed: writing to submodules ` +
        `isn't supported with the project's GitHub App yet ` +
        `(${SUBMODULE_WRITE_FOLLOW_UP_URL}).`,
    );
    this.name = "SubmoduleWriteUnsupportedError";
    this.submodulePath = submodulePath;
  }
}
