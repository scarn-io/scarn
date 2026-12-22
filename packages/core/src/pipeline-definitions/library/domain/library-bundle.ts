/**
 * A library entry's build as a **Builder bundle**: what the builder shows
 * and what opening a builder session on the entry saves as its first draft.
 * Steps convert as push sends them (`stepSpecToUpsertBody`); the pipeline
 * and automation are their compiled documents. Every item has `base: null`.
 *
 * A bundle holds agent steps and a project automation only, so builds with
 * code or MCP tool steps, steps that bring an environment, MCP servers,
 * health checks or concurrency, or a work-item automation, can't be opened
 * in the builder: `libraryBuildToBundle` says why.
 */
import { stepSpecToUpsertBody } from "@scarn/sdk/definitions/steps";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import {
  buildLibraryEntry,
  libraryCatalog,
  libraryEntryRef,
  type LibraryBuild,
  type LibraryEntry,
} from "@scarn/sdk/library";
import {
  builderBundleSchema,
  type BuilderBundleContract,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";

export type LibraryBundleResult =
  { ok: true; bundle: BuilderBundleContract } | { ok: false; reason: string };

/** The entry `ref` (`<publisher>/<key>`) names, if the catalog has it. */
export const findLibraryEntry = (ref: string): LibraryEntry | undefined =>
  libraryCatalog.find((entry) => libraryEntryRef(entry) === ref);

/**
 * The options an entry opens with: none (its schema's defaults) when its
 * schema accepts that, else its `exampleOptions`.
 */
export const defaultLibraryOptions = (entry: LibraryEntry): unknown =>
  entry.options.safeParse({}).success ? {} : entry.exampleOptions;

/** The entry built with its default options under its default base key. */
export const defaultLibraryBuild = (entry: LibraryEntry): LibraryBuild =>
  buildLibraryEntry(entry, { options: defaultLibraryOptions(entry) });

const unsupportedStepPart = (
  step: LibraryBuild["steps"][number],
): string | null => {
  if (step.kind !== "user_defined") return `a ${step.kind} step`;
  if (step.environment !== null) return "a step environment";
  if (step.opencodeMcpJson !== null) return "MCP servers";
  if (step.healthChecksJson !== null) return "health checks";
  if (step.concurrency !== undefined) return "a step concurrency limit";
  if ((step.concurrencyGroups ?? []).length > 0) return "concurrency groups";
  return null;
};

export const libraryBuildToBundle = (
  build: LibraryBuild,
): LibraryBundleResult => {
  for (const step of build.steps) {
    const part = unsupportedStepPart(step);
    if (part !== null) {
      return {
        ok: false,
        reason: `Step "${step.key}" uses ${part}, which the builder can't hold yet.`,
      };
    }
  }
  if (build.automation !== undefined && build.automation.scope !== "project") {
    return {
      ok: false,
      reason: `Its automation is ${build.automation.scope}-scoped; the builder holds project automations only.`,
    };
  }
  const parsed = builderBundleSchema.safeParse({
    steps: build.steps.map((spec) => {
      const body = stepSpecToUpsertBody(spec);
      return {
        key: body.key,
        name: body.name,
        description: body.description,
        prompt: body.prompt,
        version: 1,
        kind: body.kind,
        inputSchemaJson: body.inputSchemaJson,
        resultSchemaJson: body.resultSchemaJson,
        errors: body.errors,
        retry: body.retry,
        grants: body.grants,
        maxTurns: body.maxTurns,
        grantRequests: body.grantRequests,
        ...(body.saveOutputs === undefined || body.saveOutputs.length === 0
          ? {}
          : { saveOutputs: body.saveOutputs }),
        status: body.status,
        ...(body.repo === undefined ? {} : { repo: body.repo }),
        base: null,
      };
    }),
    pipeline:
      build.pipeline === undefined
        ? null
        : { base: null, document: build.pipeline.document },
    automation:
      build.automation === undefined
        ? null
        : { base: null, document: build.automation.document },
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      reason:
        `Its build isn't a builder bundle: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`.trim(),
    };
  }
  return { ok: true, bundle: parsed.data };
};

/** 422 `LIBRARY_ENTRY_NOT_OPENABLE`: the builder can't hold the entry's build. */
export const libraryEntryNotOpenableError = (
  entryRef: string,
  reason: string,
): CoreValidationError =>
  new CoreValidationError(
    `Library entry ${entryRef} can't be opened in the builder: ${reason}`,
    "LIBRARY_ENTRY_NOT_OPENABLE",
    { entryRef },
  );

/** The entry's default build as a bundle; throws when the builder can't hold it. */
export const defaultLibraryBundle = (
  entry: LibraryEntry,
): BuilderBundleContract => {
  const result = libraryBuildToBundle(defaultLibraryBuild(entry));
  if (!result.ok) {
    throw new Error(`${libraryEntryRef(entry)}: ${result.reason}`);
  }
  return result.bundle;
};

/**
 * What starts a build, in words, when its automation is one project rule
 * starting the pipeline on new work items with a label: "New issue
 * labelled bug". Null otherwise.
 */
export const libraryBuildTrigger = (build: LibraryBuild): string | null => {
  const document: AutomationDocument | undefined = build.automation?.document;
  if (document?.scope !== "project" || document.rules.length !== 1) {
    return null;
  }
  const [rule] = document.rules;
  if (rule?.event !== "workItem.created" || !("next" in rule)) return null;
  const routes = rule.next.routes;
  const when = routes.length === 1 ? routes[0]?.when : undefined;
  if (
    when === undefined ||
    !("path" in when) ||
    when.path !== "event.workItem.labels" ||
    when.op !== "contains" ||
    typeof when.value !== "string"
  ) {
    return null;
  }
  return `New issue labelled ${when.value}`;
};
