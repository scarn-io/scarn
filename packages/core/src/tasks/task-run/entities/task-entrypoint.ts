import { type TaskEntrypoint } from "../contracts/task-run-terms";

/** Whether `entrypoint` names something to run. */
export const taskEntrypointIsComplete = (
  entrypoint: TaskEntrypoint,
): boolean =>
  "kind" in entrypoint
    ? entrypoint.package.trim() !== "" && entrypoint.factory.trim() !== ""
    : entrypoint.sourceFile.trim() !== "";
