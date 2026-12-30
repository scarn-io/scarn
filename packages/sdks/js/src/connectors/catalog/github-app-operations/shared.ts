/**
 * Parameters and permission types the `github-app` operations share. Every
 * operation is repo-scoped (`/repos/{owner}/{repo}/…`) and names the one
 * GitHub App permission it needs, so the relay can mint an installation
 * token narrowed to the call's repo and to that permission.
 */
import type { JsonSchema, JsonSchemaObject } from "../../../json";

/** The GitHub App permissions a `github-app` operation may need. */
export type GitHubAppPermissionName =
  | "checks"
  | "statuses"
  | "contents"
  | "pull_requests"
  | "issues"
  | "actions";

export type GitHubAppPermissionLevel = "read" | "write";

/** Exactly one permission at one level, e.g. `{ checks: "write" }`. */
export type GitHubAppOperationPermission = {
  [P in GitHubAppPermissionName]: {
    readonly [K in P]: GitHubAppPermissionLevel;
  };
}[GitHubAppPermissionName];

export const repoParams = {
  owner: {
    type: "string",
    pattern: "^[A-Za-z0-9-]{1,39}$",
    description: "The account (user or organization) that owns the repository.",
  },
  repo: {
    type: "string",
    pattern: "^[A-Za-z0-9_.-]{1,100}$",
    description: "The repository's name, without the owner.",
  },
} as const satisfies Record<string, JsonSchema>;

export const integerId = (description: string): JsonSchemaObject => ({
  type: "integer",
  minimum: 1,
  description,
});

export const gitRef: JsonSchemaObject = {
  type: "string",
  minLength: 1,
  description:
    "A commit SHA, branch name (`heads/main` or `main`) or tag name (`tags/v1.0`).",
};

export const sha: JsonSchemaObject = {
  type: "string",
  pattern: "^[0-9a-fA-F]{40}$",
  description: "The full 40-character commit SHA.",
};

export const perPage: JsonSchemaObject = {
  type: "integer",
  minimum: 1,
  maximum: 100,
  description: "Results per page (1-100, default 30).",
};

export const page: JsonSchemaObject = {
  type: "integer",
  minimum: 1,
  description: "The page of results to return (default 1).",
};

export const markdownBody = (description: string): JsonSchemaObject => ({
  type: "string",
  minLength: 1,
  maxLength: 65536,
  description,
});

export const logins = (description: string): JsonSchemaObject => ({
  type: "array",
  items: { type: "string", minLength: 1 },
  description,
});

/** A JSON body with exactly these properties, `required` naming the mandatory ones. */
export const jsonBody = (
  properties: Record<string, JsonSchema>,
  required: string[] = [],
) => ({
  contentType: "application/json" as const,
  required: true,
  schema: {
    type: "object",
    properties,
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  },
});
