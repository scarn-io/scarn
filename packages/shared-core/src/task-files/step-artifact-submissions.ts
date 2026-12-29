/**
 * The record of files submitted with `scarn-submit-artifact`
 * (`.scarn/current-execution/artifacts.json`) and the checks that tie it to
 * a step's findings. Shared by the opencode plugin, which fills declared
 * artifact fields in from it, and the worker, which checks the findings file
 * against it before completing the step. Reading and writing the file and
 * checking the stored artifacts on disk live in the plugin's file helpers.
 */
import {
  findArtifactFields,
  findArtifactFieldsWithProblems,
  type ArtifactField,
  type ArtifactFieldProblem,
  type ArtifactJsonSchemaNode,
} from "@scarn/sdk/contracts/artifacts";
import { z } from "zod";

export const STEP_ARTIFACTS_RELATIVE_DIR = ".scarn/step-artifacts";
export const STEP_ARTIFACT_SUBMISSIONS_RELATIVE_PATH =
  ".scarn/current-execution/artifacts.json";

type SubmittedArtifactBase = {
  /** Path relative to the step-artifacts folder: a file, or a bundle's folder. */
  readonly stored: string;
  /** The path the agent submitted, as given. */
  readonly sourcePath: string;
  /** The file's size, or the total size of a bundle's files. */
  readonly sizeBytes: number;
};

export type SubmittedArtifactFile = SubmittedArtifactBase & {
  readonly kind: "file";
};

export type SubmittedArtifactBundle = SubmittedArtifactBase & {
  readonly kind: "bundle";
  /** The entry page, relative to the bundle folder. */
  readonly entry: string;
  readonly fileCount: number;
};

export type SubmittedArtifact = SubmittedArtifactFile | SubmittedArtifactBundle;

export type StepArtifactSubmissions = {
  readonly fields: Readonly<Record<string, SubmittedArtifact>>;
  readonly extra: readonly SubmittedArtifact[];
};

export const EMPTY_STEP_ARTIFACT_SUBMISSIONS: StepArtifactSubmissions = {
  fields: {},
  extra: [],
};

/** Declared artifact fields that can be filled in; v1 skips fields inside arrays. */
export function findSubmittableArtifactFields(
  schema: ArtifactJsonSchemaNode | null | undefined,
): ArtifactField[] {
  return findArtifactFields(schema).filter((field) => !field.inArray);
}

/**
 * `findSubmittableArtifactFields` plus each field's keyword problems, for
 * callers that must refuse a schema they don't fully understand.
 */
export function findSubmittableArtifactFieldsWithProblems(
  schema: ArtifactJsonSchemaNode | null | undefined,
): {
  readonly fields: ArtifactField[];
  readonly problems: ArtifactFieldProblem[];
} {
  const { fields, problems } = findArtifactFieldsWithProblems(schema);
  return { fields: fields.filter((field) => !field.inArray), problems };
}

const submittedArtifactBaseShape = {
  stored: z.string().min(1),
  sourcePath: z.string(),
  sizeBytes: z.number(),
};

const submittedArtifactSchema = z.union([
  z.object({
    ...submittedArtifactBaseShape,
    kind: z.literal("bundle"),
    entry: z.string().min(1),
    fileCount: z.number().int().nonnegative(),
  }),
  z.object({
    ...submittedArtifactBaseShape,
    kind: z.literal("file").default("file"),
  }),
]);

/** The shape of `artifacts.json`; files written before bundles have no `kind`. */
export const stepArtifactSubmissionsSchema = z.object({
  fields: z.record(z.string(), submittedArtifactSchema),
  extra: z.array(submittedArtifactSchema),
});

/** A step's findings as parsed JSON. */
export type StepFindingsJson =
  | string
  | number
  | boolean
  | null
  | StepFindingsJson[]
  | { [key: string]: StepFindingsJson };

type JsonObject = { [key: string]: StepFindingsJson };

function isStepFindingsObject(
  value: StepFindingsJson | undefined,
): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** The value at a field's dot path, or `undefined` when a parent is missing. */
export function readStepFindingsPath(
  root: StepFindingsJson,
  segments: readonly string[],
): StepFindingsJson | undefined {
  let current: StepFindingsJson | undefined = root;
  for (const segment of segments) {
    if (!isStepFindingsObject(current)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * Sets a dot-path value. Missing parent objects are created only for a
 * non-null value, so an absent optional parent stays absent.
 */
function writePath(
  root: JsonObject,
  segments: readonly string[],
  value: string | null,
): void {
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    const next = current[segment];
    if (isStepFindingsObject(next)) {
      current = next;
      continue;
    }
    if (value === null || next !== undefined) return;
    const created: JsonObject = {};
    current[segment] = created;
    current = created;
  }
  const last = segments.at(-1);
  if (last !== undefined) current[last] = value;
}

/** How the agent submits an artifact for `field`. */
export function artifactSubmitHint(field: string): string {
  return `call \`scarn-submit-artifact\` with \`field: "${field}"\``;
}

export type ApplyArtifactSubmissionsMode =
  /**
   * The plugin: a value the agent wrote in an artifact field is rejected, and
   * every field is filled in from the submissions.
   */
  | "fill"
  /**
   * The worker: the findings were already filled in, so each artifact field
   * must equal what the submissions record.
   */
  | "verify";

export type ApplyArtifactSubmissionsResult = {
  /** The findings with every artifact field filled in (a copy). */
  readonly findings: StepFindingsJson;
  readonly problems: readonly string[];
};

/**
 * Fills each declared artifact field from `submissions`: the stored name when
 * the field was submitted, `null` when it wasn't and the field is nullable,
 * and a problem when it wasn't and the field is required. Collects every
 * problem rather than stopping at the first.
 */
export function applyArtifactSubmissions(input: {
  readonly findings: StepFindingsJson;
  readonly fields: readonly ArtifactField[];
  readonly submissions: StepArtifactSubmissions;
  readonly mode: ApplyArtifactSubmissionsMode;
}): ApplyArtifactSubmissionsResult {
  const findings = structuredClone(input.findings);
  const problems: string[] = [];
  if (!isStepFindingsObject(findings)) return { findings, problems };

  for (const field of input.fields) {
    const segments = field.path.split(".");
    const current = readStepFindingsPath(findings, segments);
    const submitted = input.submissions.fields[field.path];
    const expected = submitted?.stored ?? null;

    if (input.mode === "fill" && current !== undefined && current !== null) {
      problems.push(
        `\`${field.path}\` is filled in from submitted artifacts. Remove it and ${artifactSubmitHint(field.path)}.`,
      );
    }
    if (
      input.mode === "verify" &&
      (current ?? null) !== expected &&
      (submitted || field.nullable)
    ) {
      problems.push(
        `\`${field.path}\` is ${JSON.stringify(current ?? null)} in the findings, but the submitted artifacts record ${JSON.stringify(expected)}.`,
      );
    }

    if (!submitted && !field.nullable) {
      problems.push(
        `\`${field.path}\` is required. Save the ${field.bundle ? "folder" : "file"} and ${artifactSubmitHint(field.path)} first.`,
      );
      continue;
    }
    writePath(findings, segments, expected);
  }

  return { findings, problems };
}
