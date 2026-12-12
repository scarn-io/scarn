import {
  parseNullableUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { ANONYMOUS_ACTOR_ID } from "@scarn/core/access/authorization/anonymous-actor";
import { SYSTEM_ACTOR_ID } from "@scarn/core/access/authorization/system-actor";
import { CoreValidationError } from "@scarn/core/lib/errors";

/**
 * Where a step, pipeline or automation version came from (plan decision 8):
 * a `push` from code, a `builder` session, or a library item installed as
 * `library:<publisher>/<key>@<version>`.
 */
export type VersionOrigin =
  "push" | "builder" | `library:${string}/${string}@${string}`;

const LIBRARY_ORIGIN = /^library:[^/@\s]+\/[^/@\s]+@[^/@\s]+$/;
const GIT_COMMIT = /^[0-9a-f]{7,64}$/i;
export const GIT_BRANCH_MAX_LENGTH = 255;

export const isVersionOrigin = (value: string): value is VersionOrigin =>
  value === "push" || value === "builder" || LIBRARY_ORIGIN.test(value);

export const parseVersionOrigin = (value: string): VersionOrigin => {
  if (!isVersionOrigin(value)) {
    throw new CoreValidationError(
      `Version origin "${value}" must be "push", "builder" or "library:<publisher>/<key>@<version>"`,
      "VERSION_ORIGIN_INVALID",
    );
  }
  return value;
};

export const libraryOrigin = (
  publisher: string,
  key: string,
  version: string,
): VersionOrigin =>
  parseVersionOrigin(`library:${publisher}/${key}@${version}`);

/** The git commit a push was made from: 7 to 64 hex characters. */
export const isGitCommit = (value: string): boolean => GIT_COMMIT.test(value);

/**
 * The user to record as a version's author: the acting user, or null when
 * the system or an anonymous caller acts.
 */
export const versionAuthorId = (actorId: UuidV7): UuidV7 | null =>
  actorId === SYSTEM_ACTOR_ID || actorId === ANONYMOUS_ACTOR_ID
    ? null
    : actorId;

/**
 * What a use case writing a version is told besides its content: the
 * origin (set by the caller, never by a client) and, for a push, the git
 * commit and branch. The author is the acting user.
 */
export type VersionOriginInput = {
  origin: VersionOrigin;
  gitCommit?: string | null | undefined;
  gitBranch?: string | null | undefined;
};

/** Who made a version and from where; never part of its content hash. */
export type VersionProvenance = {
  origin: VersionOrigin;
  createdByUserId: UuidV7 | null;
  gitCommit: string | null;
  gitBranch: string | null;
};

export type VersionProvenanceInput = {
  origin: VersionOrigin;
  createdByUserId?: UuidV7 | null | undefined;
  gitCommit?: string | null | undefined;
  gitBranch?: string | null | undefined;
};

/** The provenance of a version `actorId` writes from `origin`, with any git info sent. */
export const actorProvenance = (
  origin: VersionOrigin,
  actorId: UuidV7,
  git: Pick<VersionProvenanceInput, "gitCommit" | "gitBranch">,
): VersionProvenanceInput => ({
  origin,
  createdByUserId: versionAuthorId(actorId),
  gitCommit: git.gitCommit,
  gitBranch: git.gitBranch,
});

/** Checks and normalizes provenance for a new version. */
export const versionProvenance = (
  input: VersionProvenanceInput,
): VersionProvenance => {
  const gitCommit = input.gitCommit?.trim() || null;
  const gitBranch = input.gitBranch?.trim() || null;
  if (gitCommit !== null && !isGitCommit(gitCommit)) {
    throw new CoreValidationError(
      "Git commit must be 7 to 64 hex characters",
      "VERSION_GIT_COMMIT_INVALID",
    );
  }
  if (gitBranch !== null && gitBranch.length > GIT_BRANCH_MAX_LENGTH) {
    throw new CoreValidationError(
      `Git branch must be at most ${String(GIT_BRANCH_MAX_LENGTH)} characters`,
      "VERSION_GIT_BRANCH_INVALID",
    );
  }
  return {
    origin: parseVersionOrigin(input.origin),
    createdByUserId: parseNullableUuidV7(input.createdByUserId),
    gitCommit: gitCommit?.toLowerCase() ?? null,
    gitBranch,
  };
};

/**
 * The provenance fields a version entity's props carry. Omitted `origin`
 * means `push`, so code building an entity for anything but a new version
 * (tests, rehydrating) needn't spell it out; the use cases that write
 * versions always pass it.
 */
export type VersionProvenanceProps = {
  origin?: VersionOrigin | undefined;
  createdByUserId?: UuidV7 | null | undefined;
  gitCommit?: string | null | undefined;
  gitBranch?: string | null | undefined;
};

/** Provenance from entity props as stored, trusted as written. */
export const storedVersionProvenance = (
  props: VersionProvenanceProps,
): VersionProvenance => ({
  origin: props.origin ?? "push",
  createdByUserId: parseNullableUuidV7(props.createdByUserId),
  gitCommit: props.gitCommit ?? null,
  gitBranch: props.gitBranch ?? null,
});

/** Provenance from a stored row's columns, trusted as written. */
export const versionProvenanceFromRow = (row: {
  origin: string;
  createdByUserId: string | null;
  gitCommit: string | null;
  gitBranch: string | null;
}): VersionProvenance => ({
  origin: row.origin as VersionOrigin,
  createdByUserId: parseNullableUuidV7(row.createdByUserId),
  gitCommit: row.gitCommit,
  gitBranch: row.gitBranch,
});
