/**
 * The files an agent's tools leave in the workspace for the worker to send:
 * the grant request, the work item changes and the artifact submissions. The
 * opencode plugin writes them and the worker reads them; these are the
 * schemas and the checks that need no disk. Reading and writing the files
 * stays with the plugin and the worker.
 */
export * from "./grant-request";
export * from "./work-item-changes";
export * from "./step-artifact-submissions";
