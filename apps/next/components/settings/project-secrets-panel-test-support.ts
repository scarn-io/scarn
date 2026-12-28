import { mock } from "bun:test";
import type { ProjectSecretContract } from "@scarn/core/secrets/secret/contracts/project-secret-contracts";
import {
  parseUuidV7,
  type ProjectMemberContract,
} from "@scarn/api/frontend-contracts";

/** Fixtures for the `ProjectSecretsPanel` tests. */
export const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";

const SECRET_ID = "0198f2c4-0000-7000-8000-000000000001";

export const buildSecret = (
  overrides: Partial<Omit<ProjectSecretContract, "id">> & { id?: string } = {},
): ProjectSecretContract => ({
  projectId: parseUuidV7(PROJECT_ID),
  name: "DATADOG_API_KEY",
  lastFour: "ab12",
  sendToWorkers: false,
  updatedBy: {
    userId: parseUuidV7("0198f2c4-0000-7000-8000-0000000000aa"),
    username: "ada",
  },
  lastUsedAt: null,
  lastSent: null,
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
  ...overrides,
  id: parseUuidV7(overrides.id ?? SECRET_ID),
});

/**
 * A fake browser API client for the `ProjectSecretsPanel` tests. Call
 * `installProjectSecretsApiMock()` before importing the panel.
 */
type ApiResult = { data: unknown; error: unknown };
export type UpdateBody = {
  name?: string;
  value?: string;
  sendToWorkers?: boolean;
};
export type CreateBody = {
  name: string;
  value: string;
  sendToWorkers?: boolean;
};

export const apiState = {
  createResult: { data: null, error: null } as ApiResult,
  updateResult: { data: null, error: null } as ApiResult,
  deleteResult: { data: { deleted: true }, error: null } as ApiResult,
  members: [] as ProjectMemberContract[],
  createCalls: [] as { projectId: string; body: CreateBody }[],
  updateCalls: [] as { secretId: string; body: UpdateBody }[],
  deleteCalls: [] as string[],
};

export const resetApiState = () => {
  apiState.createResult = { data: null, error: null };
  apiState.updateResult = { data: null, error: null };
  apiState.deleteResult = { data: { deleted: true }, error: null };
  apiState.members = [];
  apiState.createCalls.length = 0;
  apiState.updateCalls.length = 0;
  apiState.deleteCalls.length = 0;
};

export const installProjectSecretsApiMock = () => {
  void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
    getBrowserScarnApiClient: () => ({
      api: {
        projects: ({ projectId }: { projectId: string }) => ({
          members: {
            get: () => Promise.resolve({ data: apiState.members, error: null }),
          },
          secrets: Object.assign(
            ({ secretId }: { secretId: string }) => ({
              patch: (body: UpdateBody) => {
                apiState.updateCalls.push({ secretId, body });
                return Promise.resolve(apiState.updateResult);
              },
              delete: () => {
                apiState.deleteCalls.push(secretId);
                return Promise.resolve(apiState.deleteResult);
              },
            }),
            {
              post: (body: CreateBody) => {
                apiState.createCalls.push({ projectId, body });
                return Promise.resolve(apiState.createResult);
              },
            },
          ),
        }),
      },
    }),
  }));
};
