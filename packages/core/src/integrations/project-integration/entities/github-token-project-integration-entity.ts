import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  GitHubRepoScopedProjectIntegrationBase,
  normalizeGitHubScope,
  type GitHubProjectIntegrationScope,
} from "./github-repo-scoped-project-integration-base";
import {
  createIssueTrackerBaseProps,
  type CreateIssueTrackerIntegrationBaseProps,
  type IssueTrackerIntegrationBaseProps,
} from "./issue-tracker-integration-base";
import type { ProjectIntegrationRowProps } from "./project-integration-entity-base";

export type GitHubTokenProjectIntegrationProps =
  IssueTrackerIntegrationBaseProps & {
    scope: GitHubProjectIntegrationScope;
  };

export type CreateGitHubTokenProjectIntegrationProps =
  CreateIssueTrackerIntegrationBaseProps & {
    scope: GitHubProjectIntegrationScope;
  };

/**
 * A GitHub integration that reads its repositories with a user's personal
 * access token, chosen on each request. It has no installation.
 */
export class GitHubTokenProjectIntegration extends GitHubRepoScopedProjectIntegrationBase {
  public readonly kind = "github_token" as const;
  public readonly authMode = "user_credential" as const;

  private constructor(props: GitHubTokenProjectIntegrationProps) {
    super(props);
  }

  static create(
    props: CreateGitHubTokenProjectIntegrationProps,
  ): GitHubTokenProjectIntegration {
    return new GitHubTokenProjectIntegration({
      ...createIssueTrackerBaseProps({
        ...props,
        id: props.id ?? createUuidV7(),
      }),
      scope: normalizeGitHubScope(props.scope),
    });
  }

  static rehydrate(
    props: GitHubTokenProjectIntegrationProps,
  ): GitHubTokenProjectIntegration {
    return new GitHubTokenProjectIntegration(props);
  }

  protected withBaseProps(props: IssueTrackerIntegrationBaseProps): this {
    return new GitHubTokenProjectIntegration({
      ...props,
      scope: this.scope,
    }) as this;
  }

  protected withScopeProps(scope: GitHubProjectIntegrationScope): this {
    return new GitHubTokenProjectIntegration({
      ...this.baseJSON(),
      scope,
    }) as this;
  }

  toJSON(): ProjectIntegrationRowProps {
    return {
      ...this.baseJSON(),
      kind: this.kind,
      installationId: null,
      externalScopeJson: {
        repos: this.scope.repos.map((repo) => ({
          id: repo.id,
          fullName: repo.fullName,
        })),
      },
    };
  }
}
