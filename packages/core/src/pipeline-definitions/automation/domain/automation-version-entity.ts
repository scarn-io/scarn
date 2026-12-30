import {
  createUuidV7,
  parseNullableUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { BuilderDraftProps } from "@scarn/core/pipeline-definitions/builder/domain/version-status";
import type { VersionStatus } from "@scarn/core/pipeline-definitions/builder/contracts/version-status";
import {
  storedVersionProvenance,
  versionProvenance,
  type VersionOrigin,
  type VersionProvenanceProps,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { normalizeDate } from "@scarn/core/work-items/work-item/domain/date-utils";
import type { AutomationDocument } from "@scarn/shared-core/automations";

export type AutomationVersionEntityProps = BuilderDraftProps &
  VersionProvenanceProps & {
  id: UuidV7;
  automationId: UuidV7;
  version: number;
  document: AutomationDocument;
  schemaVersion: number;
  contentHash: string;
  publishedAt: Date | string;
  /** Omitted means `active`. */
  status?: VersionStatus | undefined;
};

export type CreateAutomationVersionEntityProps = Omit<
  AutomationVersionEntityProps,
  "id"
> & { id?: UuidV7 | undefined };

/** One published version of an automation: a validated document. Never changes once stored. */
export class AutomationVersionEntity {
  public readonly id: UuidV7;
  public readonly automationId: UuidV7;
  public readonly version: number;
  public readonly document: AutomationDocument;
  public readonly schemaVersion: number;
  public readonly contentHash: string;
  public readonly publishedAt: Date;
  public readonly status: VersionStatus;
  public readonly builderSessionId: UuidV7 | null;
  public readonly savedByTaskRunId: UuidV7 | null;
  public readonly baseVersion: number | null;
  public readonly origin: VersionOrigin;
  public readonly createdByUserId: UuidV7 | null;
  public readonly gitCommit: string | null;
  public readonly gitBranch: string | null;

  private constructor(props: AutomationVersionEntityProps) {
    if (!Number.isInteger(props.version) || props.version < 1) {
      throw new CoreValidationError(
        "Automation version must be a positive integer",
        "AUTOMATION_VERSION_INVALID",
      );
    }
    const publishedAt = normalizeDate(props.publishedAt);
    if (!publishedAt) {
      throw new CoreValidationError(
        "Automation version needs a publish time",
        "AUTOMATION_VERSION_PUBLISHED_AT_REQUIRED",
      );
    }
    this.id = parseUuidV7(props.id);
    this.automationId = parseUuidV7(props.automationId);
    this.version = props.version;
    this.document = props.document;
    this.schemaVersion = props.schemaVersion;
    this.contentHash = props.contentHash;
    this.publishedAt = publishedAt;
    this.status = props.status ?? "active";
    this.builderSessionId = parseNullableUuidV7(props.builderSessionId);
    this.savedByTaskRunId = parseNullableUuidV7(props.savedByTaskRunId);
    this.baseVersion = props.baseVersion ?? null;
    const provenance = storedVersionProvenance(props);
    this.origin = provenance.origin;
    this.createdByUserId = provenance.createdByUserId;
    this.gitCommit = provenance.gitCommit;
    this.gitBranch = provenance.gitBranch;
  }

  static create(
    props: CreateAutomationVersionEntityProps,
  ): AutomationVersionEntity {
    return new AutomationVersionEntity({
      ...props,
      ...versionProvenance({ ...props, origin: props.origin ?? "push" }),
      id: props.id ?? createUuidV7(),
    });
  }

  static rehydrate(
    props: AutomationVersionEntityProps,
  ): AutomationVersionEntity {
    return new AutomationVersionEntity(props);
  }
}
