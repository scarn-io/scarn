import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/**
 * A draft a designer chat saved (ADR 0029); it never runs live. A step's
 * `draft` status alone isn't enough: hand-authored drafts have no session.
 */
export const isBuilderDraft = (version: {
  status: string;
  builderSessionId: UuidV7 | null;
}): boolean => version.status === "draft" && version.builderSessionId !== null;

/** Who saved a builder draft and what it edits (ADR 0029); null for anything else. */
export type BuilderDraftProps = {
  /** The designer chat (conversation) that saved the draft. */
  builderSessionId?: UuidV7 | null | undefined;
  /** The task run that saved it, when an agent did. */
  savedByTaskRunId?: UuidV7 | null | undefined;
  /** The active version the draft edits; null when it creates the key. */
  baseVersion?: number | null | undefined;
};
