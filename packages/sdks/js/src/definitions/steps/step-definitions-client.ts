import type { ScarnClientOptions } from "../../client";
import { createApiClient } from "../../create-api-client";
import { StepDefinitions } from "../../generated/sdk.gen";
import type { PostApiStepDefinitionsData } from "../../generated/types.gen";
import type { StepDefinitionSpec } from "./define-step";
import {
  stepSpecToUpsertBody,
  type UpsertStepDefinitionInput,
} from "./step-spec-body";
import { toStepSpec } from "./step-handle";

/** The git commit and branch a push was made from, sent with the request body. */
type PushGit = { gitCommit?: string; gitBranch?: string };

type RequestOptions = {
  headers?: Record<string, unknown> | undefined;
};

export type CreateStepDefinitionInput = PostApiStepDefinitionsData["body"];

export function createStepDefinitionsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): ReturnType<typeof buildStepDefinitionsClient> {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return buildStepDefinitionsClient(new StepDefinitions({ client }));
}

const buildStepDefinitionsClient = (stepDefinitions: StepDefinitions) => {
  return {
    listByProjectId: async (projectId: string, options?: RequestOptions) => {
      const result = await stepDefinitions.listStepDefinitions({
        query: { projectId },
        headers: options?.headers,
      });
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.data;
    },
    create: async (
      body: CreateStepDefinitionInput,
      options?: RequestOptions,
    ) => {
      const result = await stepDefinitions.createStepDefinition({
        body,
        headers: options?.headers,
      });
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.data;
    },
    /**
     * Upserts a step definition by (projectId, key); the server numbers the
     * version and returns it. Accepts a
     * step handle from `defineStep()`/`codeStep()` or a plain spec directly —
     * no separate fetch-existing/branch-on-id step needed. The body is
     * `stepSpecToUpsertBody`'s.
     */
    upsertFromSpec: async (
      projectId: string,
      step: StepDefinitionSpec,
      options?: RequestOptions & { git?: PushGit | undefined },
    ) => {
      const body: UpsertStepDefinitionInput = {
        ...stepSpecToUpsertBody(toStepSpec(step)),
        projectId,
      };
      const result = await stepDefinitions.upsertStepDefinition({
        body: { ...body, ...options?.git },
        headers: options?.headers,
      });
      if (result.error) throw new Error(JSON.stringify(result.error));
      return result.data;
    },
  };
};
