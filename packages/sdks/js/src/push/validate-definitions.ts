/**
 * Push's server-side check: sends every collected definition, each as the
 * body its publish route takes, to `POST /api/projects/:projectId/definitions/validate`
 * in one request, and turns the issues it answers with into one
 * `DefinitionsInvalidError` naming each issue's source file.
 */
import type { ScarnClientOptions } from "../client";
import { createApiClient } from "../create-api-client";
import { ScarnApiError } from "../errors";
import { Definitions } from "../generated/sdk.gen";
import type {
  PostApiProjectsByProjectIdDefinitionsValidateData,
  PostApiProjectsByProjectIdDefinitionsValidateResponses,
} from "../generated/types.gen";
import { AuthoringError } from "../pipelines/errors";
import type { StepDefinitionSpec } from "../steps";
import { stepSpecToUpsertBody } from "../steps/step-spec-body";
import { toStepSpec } from "../steps/step-handle";
import type {
  CollectedConcurrencyGroup,
  CollectedEnvironment,
  CollectedProjectConnector,
} from "./collect-definitions";
import type { PipelineDocumentFile } from "./collect-pipeline-documents";

export type DefinitionBatch =
  PostApiProjectsByProjectIdDefinitionsValidateData["body"];
export type DefinitionBatchResult =
  PostApiProjectsByProjectIdDefinitionsValidateResponses[200];
export type DefinitionBatchIssue = DefinitionBatchResult["issues"][number];
export type DefinitionKind = DefinitionBatchIssue["kind"];

export type DefinitionsClient = {
  validate(
    projectId: string,
    batch: DefinitionBatch,
  ): Promise<DefinitionBatchResult>;
};

export function createDefinitionsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): DefinitionsClient {
  const definitions = new Definitions({
    client: createApiClient(baseUrl, { fetch: options?.fetch }),
  });
  return {
    validate: async (projectId, batch) => {
      const result = await definitions.validateDefinitions({
        path: { projectId },
        body: batch,
      });
      if (result.error !== undefined) {
        throw new ScarnApiError({
          body: result.error,
          status: result.response.status,
        });
      }
      return result.data;
    },
  };
}

/** One problem the server found in one definition, at its source file. */
export class DefinitionIssueError extends AuthoringError {
  readonly kind: DefinitionKind;
  /** The definition's key or name; `#<index>` for one without. */
  readonly key: string;
  /** The builder file the definition came from, when known. */
  readonly file: string | null;
  /** JSON pointer inside the definition's publish body; "" for all of it. */
  readonly path: string;
  /** The server's `<KIND>_<RULE>` code, as its publish route returns it. */
  readonly serverCode: string;

  constructor(issue: DefinitionBatchIssue, file: string | null) {
    super(
      "DEFINITION_INVALID",
      `${file ?? `${issue.kind} ${issue.key}`}: ${issue.path || "/"}: ${issue.code}: ${issue.message}`,
      null,
    );
    this.name = "DefinitionIssueError";
    this.kind = issue.kind;
    this.key = issue.key;
    this.file = file;
    this.path = issue.path;
    this.serverCode = issue.code;
  }
}

/** Every issue the server found in a push's definitions; nothing was written. */
export class DefinitionsInvalidError extends AuthoringError {
  readonly issues: readonly DefinitionIssueError[];

  constructor(issues: readonly DefinitionIssueError[]) {
    super(
      "DEFINITIONS_INVALID",
      [
        `The server rejected ${String(issues.length)} definition issue${issues.length === 1 ? "" : "s"}. Nothing was pushed.`,
        ...issues.map((issue) => `  ${issue.message}`),
      ].join("\n"),
      null,
    );
    this.name = "DefinitionsInvalidError";
    this.issues = issues;
  }
}

export type PushDefinitions = {
  readonly environments: readonly CollectedEnvironment[];
  readonly concurrencyGroups: readonly CollectedConcurrencyGroup[];
  readonly connectors: readonly CollectedProjectConnector[];
  readonly steps: readonly StepDefinitionSpec[];
  /** The file each step came from, by key. */
  readonly stepFiles: ReadonlyMap<string, string>;
  readonly pipelines: readonly PipelineDocumentFile[];
  readonly automations: readonly PipelineDocumentFile[];
};

/** Each definition as the body its publish route takes, plus its key or name. */
export function definitionBatch(definitions: PushDefinitions): DefinitionBatch {
  return {
    environments: definitions.environments.map(({ name, content }) => ({
      name,
      content: { ...content },
    })),
    concurrencyGroups: definitions.concurrencyGroups.map(
      ({ key, content }) => ({ key, content: { ...content } }),
    ),
    connectors: definitions.connectors.map(({ definition }) => ({
      ...definition,
    })),
    steps: definitions.steps.map((spec) => ({
      ...stepSpecToUpsertBody(toStepSpec(spec)),
    })),
    pipelines: definitions.pipelines.map(({ key, document }) => ({
      key,
      document,
    })),
    automations: definitions.automations.map(({ key, document }) => ({
      key,
      document,
    })),
  };
}

/** The builder file of the definition an issue is about, or null. */
function issueFile(
  { kind, key }: DefinitionBatchIssue,
  definitions: PushDefinitions,
): string | null {
  const byIndex = /^#(\d+)$/.exec(key);
  const index = byIndex === null ? undefined : Number(byIndex[1]);
  switch (kind) {
    case "environment":
      return (
        definitions.environments.find((item) => item.name === key)
          ?.sourceFile ?? null
      );
    case "concurrencyGroup":
      return (
        definitions.concurrencyGroups.find((item) => item.key === key)
          ?.sourceFile ?? null
      );
    case "connector":
      return (
        (index === undefined
          ? definitions.connectors.find((item) => item.id === key)
          : definitions.connectors[index]
        )?.sourceFile ?? null
      );
    case "step": {
      const stepKey = index === undefined ? key : definitions.steps[index]?.key;
      return stepKey === undefined
        ? null
        : (definitions.stepFiles.get(stepKey) ?? null);
    }
    case "pipeline":
      return (
        definitions.pipelines.find((item) => item.key === key)?.file ?? null
      );
    case "automation":
      return (
        definitions.automations.find((item) => item.key === key)?.file ?? null
      );
  }
}

/**
 * Sends every definition to the server's validate route and throws a
 * `DefinitionsInvalidError` carrying one `DefinitionIssueError` per issue,
 * before anything is written.
 */
export async function assertDefinitionsValidOnServer(
  definitions: PushDefinitions,
  projectId: string,
  client: DefinitionsClient,
): Promise<void> {
  let result: DefinitionBatchResult;
  try {
    result = await client.validate(projectId, definitionBatch(definitions));
  } catch (error) {
    if (!(error instanceof ScarnApiError)) throw error;
    throw new Error(
      `Could not validate the definitions: ${error.message}. Nothing was pushed.`,
      { cause: error },
    );
  }
  if (result.valid && result.issues.length === 0) return;
  throw new DefinitionsInvalidError(
    result.issues.map(
      (issue) => new DefinitionIssueError(issue, issueFile(issue, definitions)),
    ),
  );
}
