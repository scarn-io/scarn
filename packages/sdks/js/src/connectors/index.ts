/**
 * `@scarn/sdk/connectors`: the connector catalog (`defineConnector`,
 * `CONNECTORS` and each connector under its short name), machine overrides, and the
 * HTTP operation format.
 */
export * from "./define-connector";
export * from "./auth";
export * from "./backend";
export * from "./http-connector";
export * from "./http-operations";
export type { JsonSchema, JsonSchemaObject } from "../json";
export * from "./http-urls";
export * from "./http-oauth";
export * from "./openapi-import";
export * from "./catalog-ids";
export * from "./connector-catalog";
export {
  githubAppOperationPermission,
  githubAppOperationPermissions,
  type GitHubAppOperationName,
  type GitHubAppOperationPermission,
  type GitHubAppPermissionLevel,
  type GitHubAppPermissionName,
} from "./catalog/github-app.operations";
export * from "./machine-overrides";
export * from "./machine-keys";
export * from "./project-connector-definition";
