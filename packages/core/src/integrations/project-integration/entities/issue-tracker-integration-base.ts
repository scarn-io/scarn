import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { WorkItemPlatform } from "@scarn/core/work-items/work-item/contracts/work-item-platform";
import {
  createSharedProps,
  ProjectIntegrationEntityBase,
  type ProjectIntegrationAuthMode,
  type ProjectIntegrationEntityBaseProps,
} from "./project-integration-entity-base";

/** The fields every issue-tracker integration carries regardless of kind. */
export type IssueTrackerIntegrationBaseProps =
  ProjectIntegrationEntityBaseProps & {
    lastSyncedAt: Date | null;
    firstSyncHorizonDays: number | null;
  };

export type CreateIssueTrackerIntegrationBaseProps = {
  id?: UuidV7 | undefined;
  projectId: UuidV7;
  firstSyncHorizonDays?: number | null | undefined;
};

export const createIssueTrackerBaseProps = (
  props: CreateIssueTrackerIntegrationBaseProps & { id: UuidV7 },
): IssueTrackerIntegrationBaseProps => ({
  ...createSharedProps(props),
  lastSyncedAt: null,
  firstSyncHorizonDays: props.firstSyncHorizonDays ?? null,
});

/**
 * Shared base for the issue-tracker variants, which sync work items in from
 * a platform: the sync bookkeeping (`lastSyncedAt`, `firstSyncHorizonDays`)
 * and its transitions. `platform` and `authMode` are fixed by each
 * variant's `kind`, so they can never disagree. Transitions return `this`
 * so a narrowed variant keeps its type.
 */
export abstract class IssueTrackerIntegrationBase extends ProjectIntegrationEntityBase {
  public readonly category = "issue_tracker" as const;
  public abstract readonly platform: WorkItemPlatform;
  public abstract readonly authMode: ProjectIntegrationAuthMode;
  public readonly lastSyncedAt: Date | null;
  public readonly firstSyncHorizonDays: number | null;

  protected constructor(props: IssueTrackerIntegrationBaseProps) {
    const { lastSyncedAt, firstSyncHorizonDays, ...shared } = props;
    if (
      firstSyncHorizonDays !== null &&
      (!Number.isInteger(firstSyncHorizonDays) || firstSyncHorizonDays < 0)
    ) {
      throw new CoreValidationError(
        "Project integration firstSyncHorizonDays must be a non-negative integer",
        "PROJECT_INTEGRATION_FIRST_SYNC_HORIZON_DAYS_INVALID",
      );
    }
    super(shared);
    this.lastSyncedAt = lastSyncedAt;
    this.firstSyncHorizonDays = firstSyncHorizonDays;
  }

  /**
   * Rebuilds this variant with the given shared fields, carrying over its own
   * kind-specific fields unchanged.
   */
  protected abstract withBaseProps(
    props: IssueTrackerIntegrationBaseProps,
  ): this;

  withSyncSuccess(syncedAt: Date): this {
    return this.withBaseProps({
      ...this.baseJSON(),
      status: "active",
      lastSyncedAt: syncedAt,
      lastError: null,
    });
  }

  withSyncError(message: string, occurredAt: Date): this {
    return this.withBaseProps({
      ...this.baseJSON(),
      status: "error",
      lastError: message,
      updatedAt: occurredAt,
    });
  }

  protected override baseJSON(): IssueTrackerIntegrationBaseProps {
    return {
      ...super.baseJSON(),
      lastSyncedAt: this.lastSyncedAt,
      firstSyncHorizonDays: this.firstSyncHorizonDays,
    };
  }
}
