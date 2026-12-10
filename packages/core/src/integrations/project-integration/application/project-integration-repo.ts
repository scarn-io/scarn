import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type {
  GitHubAppProjectIntegration,
  ProjectIntegrationEntity,
  SlackProjectIntegration,
} from "../domain/project-integration-entity";

/** Which project integration listens in a Slack channel. */
export type SlackChannelMapping = {
  channelId: string;
  integrationId: UuidV7;
  projectId: UuidV7;
};

export type ProjectIntegrationRepo = {
  create(
    integration: ProjectIntegrationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity>;
  save(
    integration: ProjectIntegrationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity>;
  findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity | null>;
  listByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectIntegrationEntity[]>;
  findByInstallationId(
    installationId: string,
    dbExecutor?: DbExecutor,
  ): Promise<GitHubAppProjectIntegration[]>;
  listSlackByInstallation(
    slackInstallationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackProjectIntegration[]>;
  /** The integrations already listening in any of `channelIds` of workspace `teamId`. */
  listSlackChannelMappings(
    teamId: string,
    channelIds: readonly string[],
    dbExecutor?: DbExecutor,
  ): Promise<SlackChannelMapping[]>;
  /** The Slack integration listening in channel `channelId` of workspace `teamId`. */
  findSlackByChannel(
    teamId: string,
    channelId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackProjectIntegration | null>;
  listActive(
    dbExecutor?: DbExecutor,
    options?: { pageSize?: number },
  ): Promise<ProjectIntegrationEntity[]>;
  delete(
    id: UuidV7,
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
  deleteByInstallationId(
    installationId: string,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
};
