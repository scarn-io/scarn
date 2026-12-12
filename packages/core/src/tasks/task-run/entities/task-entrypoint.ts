import type { AnyJsonObject } from "@scarn/core/common/contracts/json";

/**
 * A `kind: "code"` task's portable entrypoint, copied from its step: the
 * module the worker imports from its own checkout to find the step function,
 * or a factory in an npm package the worker installs into its cache.
 */
export type TaskEntrypoint =
  | {
      sourceFile: string;
    }
  | {
      kind: "package";
      package: string;
      versionSpec: string;
      resolvedVersion: string;
      integrity: string;
      module: string;
      factory: string;
      options: AnyJsonObject;
    };

/** Whether `entrypoint` names something to run. */
export const taskEntrypointIsComplete = (
  entrypoint: TaskEntrypoint,
): boolean =>
  "kind" in entrypoint
    ? entrypoint.package.trim() !== "" && entrypoint.factory.trim() !== ""
    : entrypoint.sourceFile.trim() !== "";
