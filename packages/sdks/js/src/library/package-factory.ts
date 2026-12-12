/**
 * Which `@scarn/sdk` factory, called with which options, made a library code
 * step. A library factory (`jiraIssueImport`, `githubIssueImport`) tags the
 * step it returns, so a server installing a library entry can store the step
 * as a package entrypoint (`{ kind: "package", ... }`) that the worker
 * rebuilds by calling the same factory with the same options.
 *
 * The tag is a non-enumerable property: it never becomes a spec field, so
 * push and `toStepSpec` don't see it.
 */
import type { JsonObject } from "../contracts/pipeline-document/json";

export type StepPackageFactory = {
  readonly package: "@scarn/sdk";
  /** The package subpath the factory is exported from, e.g. `library/jira`. */
  readonly module: string;
  readonly factory: string;
  /** The factory's options, as JSON; `options.key` is the step's key. */
  readonly options: JsonObject;
};

const PACKAGE_FACTORY = "packageFactory";

/** Tags `step` with the factory that made it; returns `step`. */
export function tagStepPackageFactory<T extends object>(
  step: T,
  factory: {
    readonly module: string;
    readonly factory: string;
    /** Plain JSON-able options; copied through JSON. */
    readonly options: object;
  },
): T {
  const tag: StepPackageFactory = {
    package: "@scarn/sdk",
    module: factory.module,
    factory: factory.factory,
    options: JSON.parse(JSON.stringify(factory.options)) as JsonObject,
  };
  Object.defineProperty(step, PACKAGE_FACTORY, {
    value: tag,
    enumerable: false,
  });
  return step;
}

/** The factory a library code step was tagged with, if any. */
export function stepPackageFactory(
  // eslint-disable-next-line local/no-unknown-parameter-type -- any step handle or spec
  step: unknown,
): StepPackageFactory | undefined {
  if (typeof step !== "function" && typeof step !== "object") return undefined;
  if (step === null) return undefined;
  const tag = (step as { [PACKAGE_FACTORY]?: StepPackageFactory })[
    PACKAGE_FACTORY
  ];
  return tag;
}
