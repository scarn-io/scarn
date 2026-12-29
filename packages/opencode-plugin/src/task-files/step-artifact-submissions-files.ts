/**
 * Reads and writes `.scarn/current-execution/artifacts.json` and checks the
 * stored artifacts it names on disk. The plugin's `scarn-submit-artifact`
 * and `scarn-submit-step-findings` tools and the worker's findings check
 * use these.
 */
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  artifactAcceptsFile,
  artifactFileExtension,
  type ArtifactField,
} from "@scarn/sdk/contracts/artifacts";
import {
  artifactSubmitHint,
  EMPTY_STEP_ARTIFACT_SUBMISSIONS,
  readStepFindingsPath,
  STEP_ARTIFACT_SUBMISSIONS_RELATIVE_PATH,
  STEP_ARTIFACTS_RELATIVE_DIR,
  stepArtifactSubmissionsSchema,
  type StepArtifactSubmissions,
  type StepFindingsJson,
} from "@scarn/shared-core/task-files";

export function buildStepArtifactsDir(workspacePath: string): string {
  return path.join(workspacePath, STEP_ARTIFACTS_RELATIVE_DIR);
}

export function buildStepArtifactSubmissionsPath(
  workspacePath: string,
): string {
  return path.join(workspacePath, STEP_ARTIFACT_SUBMISSIONS_RELATIVE_PATH);
}

/** Reads `artifacts.json`; a missing file means nothing was submitted. */
export async function readStepArtifactSubmissions(
  workspacePath: string,
): Promise<StepArtifactSubmissions> {
  let raw: string;
  try {
    raw = await readFile(
      buildStepArtifactSubmissionsPath(workspacePath),
      "utf8",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return EMPTY_STEP_ARTIFACT_SUBMISSIONS;
    }
    throw error;
  }
  const parsed = stepArtifactSubmissionsSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `${STEP_ARTIFACT_SUBMISSIONS_RELATIVE_PATH} is malformed: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

export async function writeStepArtifactSubmissions(
  workspacePath: string,
  submissions: StepArtifactSubmissions,
): Promise<void> {
  const filePath = buildStepArtifactSubmissionsPath(workspacePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    `${JSON.stringify(submissions, null, 2)}\n`,
    "utf8",
  );
}

type StoredArtifactState =
  | { readonly kind: "missing" }
  | { readonly kind: "file"; readonly empty: boolean }
  | {
      readonly kind: "directory";
      readonly empty: boolean;
      readonly hasEntry: boolean;
    };

async function readStoredArtifact(
  absolutePath: string,
  entry: string | null,
): Promise<StoredArtifactState> {
  const stats = await stat(absolutePath).catch(() => null);
  if (stats?.isFile()) return { kind: "file", empty: stats.size === 0 };
  if (!stats?.isDirectory()) return { kind: "missing" };
  const children = await readdir(absolutePath).catch(() => []);
  const entryStats = entry
    ? await stat(path.join(absolutePath, entry)).catch(() => null)
    : null;
  return {
    kind: "directory",
    empty: children.length === 0,
    hasEntry: !!entryStats?.isFile(),
  };
}

/**
 * Why the stored artifact at `relativePath` can't fill `field`, or null.
 * A file field needs a non-empty file; a bundle field needs a non-empty
 * folder holding its entry page.
 */
function storedArtifactProblem(
  field: ArtifactField,
  relativePath: string,
  state: StoredArtifactState,
): string | null {
  if (field.bundle) {
    if (state.kind === "file") {
      return `${relativePath} is a file, and a bundle field needs a folder`;
    }
    if (state.kind === "missing" || state.empty) {
      return `${relativePath} is missing or empty`;
    }
    if (!state.hasEntry) {
      return `${relativePath} has no entry page ${field.bundle.entry}`;
    }
    return null;
  }
  if (state.kind === "directory") {
    return `${relativePath} is a folder, and a file field needs a file`;
  }
  if (state.kind === "missing" || state.empty) {
    return `${relativePath} is missing or empty`;
  }
  return null;
}

/**
 * Checks every submitted field's stored artifact is still there: a
 * non-empty file for a file field, a non-empty folder holding the entry page
 * for a bundle field.
 */
export async function checkSubmittedArtifactFiles(input: {
  readonly workspacePath: string;
  readonly fields: readonly ArtifactField[];
  readonly submissions: StepArtifactSubmissions;
}): Promise<string[]> {
  const artifactsDir = buildStepArtifactsDir(input.workspacePath);
  const problems: string[] = [];
  for (const field of input.fields) {
    const submitted = input.submissions.fields[field.path];
    if (!submitted) continue;
    const relativePath = path.posix.join(
      STEP_ARTIFACTS_RELATIVE_DIR,
      submitted.stored,
    );
    const again = field.bundle
      ? "Save the folder again"
      : "Save the file again";
    const expectedKind = field.bundle ? "bundle" : "file";
    if (submitted.kind !== expectedKind) {
      problems.push(
        `\`${field.path}\` is a ${expectedKind} field, but ${submitted.stored} was submitted as a ${submitted.kind}. ${again} and ${artifactSubmitHint(field.path)}.`,
      );
      continue;
    }
    const state = await readStoredArtifact(
      path.join(artifactsDir, submitted.stored),
      field.bundle?.entry ?? null,
    );
    const problem = storedArtifactProblem(field, relativePath, state);
    if (problem) {
      problems.push(
        `\`${field.path}\` was submitted as ${submitted.stored}, but ${problem}. ${again} and ${artifactSubmitHint(field.path)}.`,
      );
    }
  }
  return problems;
}

function isInsideArtifactsDir(value: string): boolean {
  const normalized = path.posix.normalize(value);
  return (
    normalized === value &&
    !value.includes("\\") &&
    !path.posix.isAbsolute(value) &&
    value !== "." &&
    value !== ".." &&
    !value.startsWith("../") &&
    !value.endsWith("/")
  );
}

/**
 * Checks the artifact fields a code step returned (`Artifact.path(...)`
 * values): each must be a path inside the step-artifacts folder naming a
 * non-empty file with an accepted extension, or, for a bundle field, a
 * non-empty folder holding the entry page. `null` and absent values are left
 * to the schema check.
 */
export async function checkReturnedArtifactPaths(input: {
  readonly workspacePath: string;
  readonly fields: readonly ArtifactField[];
  readonly findings: StepFindingsJson;
}): Promise<string[]> {
  const artifactsDir = buildStepArtifactsDir(input.workspacePath);
  const problems: string[] = [];
  for (const field of input.fields) {
    const value = readStepFindingsPath(input.findings, field.path.split("."));
    if (value === undefined || value === null) continue;
    if (typeof value !== "string" || !isInsideArtifactsDir(value)) {
      problems.push(
        `\`${field.path}\` must be a path relative to ${STEP_ARTIFACTS_RELATIVE_DIR} (use \`Artifact.path("<name>")\`), got ${JSON.stringify(value)}.`,
      );
      continue;
    }
    const state = await readStoredArtifact(
      path.join(artifactsDir, value),
      field.bundle?.entry ?? null,
    );
    const problem = storedArtifactProblem(
      field,
      path.posix.join(STEP_ARTIFACTS_RELATIVE_DIR, value),
      state,
    );
    if (problem) {
      problems.push(`\`${field.path}\` is ${value}, but ${problem}.`);
      continue;
    }
    if (!field.bundle && !artifactAcceptsFile(field.accept, value)) {
      problems.push(
        `\`${field.path}\` accepts ${field.accept.join(", ")}, but ${value} has ${artifactFileExtension(value) || "no extension"}.`,
      );
    }
  }
  return problems;
}
