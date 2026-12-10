import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";

export const PROJECT_INTEGRATION_STATUSES = [
  "active",
  "paused",
  "error",
] as const;
export type ProjectIntegrationStatus =
  (typeof PROJECT_INTEGRATION_STATUSES)[number];

/** The integration kinds, matching the `project_integration_kind` pgEnum. */
export const PROJECT_INTEGRATION_KINDS = [
  "github_app",
  "github_token",
  "bitbucket",
  "jira",
  "slack",
] as const;
export type ProjectIntegrationKind = (typeof PROJECT_INTEGRATION_KINDS)[number];

/**
 * What an integration is for, fixed by its kind: `issue_tracker` kinds sync
 * work items in; `chat` kinds start chats from messages.
 */
export const PROJECT_INTEGRATION_CATEGORIES = [
  "issue_tracker",
  "chat",
] as const;
export type ProjectIntegrationCategory =
  (typeof PROJECT_INTEGRATION_CATEGORIES)[number];

export const PROJECT_INTEGRATION_AUTH_MODES = [
  "github_app",
  "user_credential",
] as const;
export type ProjectIntegrationAuthMode =
  (typeof PROJECT_INTEGRATION_AUTH_MODES)[number];

/** The fields every project integration carries regardless of kind. */
export type ProjectIntegrationEntityBaseProps = {
  id: UuidV7;
  projectId: UuidV7;
  status: ProjectIntegrationStatus;
  lastError: string | null;
  createdAt?: Date | null | undefined;
  updatedAt?: Date | null | undefined;
};

/**
 * The flat `project_integrations` row shape every variant's `toJSON()`
 * returns and `ProjectIntegrationEntity.rehydrate` dispatches on. The
 * installation ids, sync fields and settings are nullable and the scope and
 * settings are untyped JSON here; each variant requires or forbids and
 * parses them. Issue-tracker kinds leave the Slack fields out.
 */
export type ProjectIntegrationRowProps = ProjectIntegrationEntityBaseProps & {
  kind: ProjectIntegrationKind;
  installationId: string | null;
  slackInstallationId?: string | null | undefined;
  externalScopeJson: AnyJsonValue;
  settingsJson?: AnyJsonValue | null | undefined;
  lastSyncedAt: Date | null;
  firstSyncHorizonDays: number | null;
};

export const createSharedProps = (props: {
  id: UuidV7;
  projectId: UuidV7;
}): ProjectIntegrationEntityBaseProps => ({
  id: props.id,
  projectId: props.projectId,
  status: "active",
  lastError: null,
});

/**
 * Shared base for every `ProjectIntegrationEntity` variant (see
 * `domain/project-integration-entity.ts` for the union): identity, status
 * and the last error. `category` is fixed by each variant's `kind`.
 * Issue-tracker variants extend `IssueTrackerIntegrationBase`.
 */
export abstract class ProjectIntegrationEntityBase {
  public abstract readonly kind: ProjectIntegrationKind;
  public abstract readonly category: ProjectIntegrationCategory;
  public readonly id: UuidV7;
  public readonly projectId: UuidV7;
  public readonly status: ProjectIntegrationStatus;
  public readonly lastError: string | null;
  public readonly createdAt: Date | null | undefined;
  public readonly updatedAt: Date | null | undefined;

  protected constructor(props: ProjectIntegrationEntityBaseProps) {
    this.id = parseUuidV7(props.id);
    this.projectId = parseUuidV7(props.projectId);
    this.status = props.status;
    this.lastError = props.lastError;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
  }

  abstract toJSON(): ProjectIntegrationRowProps;

  protected baseJSON(): ProjectIntegrationEntityBaseProps {
    return {
      id: this.id,
      projectId: this.projectId,
      status: this.status,
      lastError: this.lastError,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
