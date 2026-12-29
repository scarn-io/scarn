/**
 * Node ids, step keys and rule keys: letters, digits, `_` and `-`, starting
 * with a letter or digit. A copy of `@scarn/shared-core/pipelines`'
 * `NODE_ID_PATTERN` (the SDK imports no workspace package);
 * `packages/shared-core/tests/pipelines/sdk-copies.test.ts` checks they match.
 */
export const NODE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
