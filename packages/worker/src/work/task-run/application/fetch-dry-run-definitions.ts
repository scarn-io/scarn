import type { createScarnClient } from "@scarn/sdk";
import type { EnvironmentRef } from "@scarn/sdk/environment";
import type { HealthCheck } from "@scarn/sdk/health-checks";
import type { RepoConfig } from "@scarn/sdk/repo-config";
import type { OpenCodeMcpServers } from "../../../common/contracts/opencode-mcp";
import { ConfigurationError } from "../../../lib/errors";
import type { DryRunStepKind } from "./dry-run-step-checks";

/** The project and step definition reads every dry run starts from. */

export type StepDefinitionForDryRun = {
  id: string;
  key: string;
  name: string;
  kind: DryRunStepKind;
  environment: EnvironmentRef;
  repo: RepoConfig;
  resultSchemaJson: Record<string, unknown> | null;
  opencodeMcpJson: OpenCodeMcpServers | null;
  healthChecksJson: HealthCheck[] | null;
};

export async function fetchProjectGitUrl(
  client: ReturnType<typeof createScarnClient>,
  projectId: string,
): Promise<string> {
  const result = await client.projects.getProject({
    path: { projectId },
  });
  const gitUrl = (result.data as { gitUrl?: string } | undefined)?.gitUrl;
  if (!gitUrl) {
    throw new ConfigurationError(
      `Could not resolve the git URL for project ${projectId}.`,
    );
  }
  return gitUrl;
}

export async function fetchStepDefinition(
  client: ReturnType<typeof createScarnClient>,
  stepDefinitionId: string,
): Promise<StepDefinitionForDryRun> {
  const result = await client.stepDefinitions.getStepDefinition({
    path: { stepDefinitionId },
  });
  const data = result.data as StepDefinitionForDryRun | undefined;
  if (!data) {
    throw new ConfigurationError(
      `Step definition ${stepDefinitionId} was not found.`,
    );
  }
  return {
    id: data.id,
    key: data.key,
    name: data.name,
    kind: data.kind,
    environment: data.environment,
    repo: data.repo,
    resultSchemaJson: data.resultSchemaJson,
    opencodeMcpJson: data.opencodeMcpJson,
    healthChecksJson: data.healthChecksJson,
  };
}
