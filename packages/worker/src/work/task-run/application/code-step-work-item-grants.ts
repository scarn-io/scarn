/**
 * Whether a code step has a `project` work-item grant, the only kind a code
 * step may hold; its `context.workItems` calls then need the step bridge
 * (ADR 0018) even when the step declares no MCP servers. The server may also
 * send grants on other resources (such as `pipelineDraft`), which don't count.
 */
export function hasProjectWorkItemGrant(
  grants: readonly { resource: string; scope?: string }[] | undefined,
): boolean {
  return (grants ?? []).some(
    (grant) => grant.resource === "workItem" && grant.scope === "project",
  );
}

/**
 * Whether a code step has a `Features.store` grant; its `context.store`
 * calls then need the step bridge (ADR 0036) even when the step declares no
 * MCP servers and holds no work-item grant.
 */
export function hasStoreGrant(
  grants: readonly { resource: string }[] | undefined,
): boolean {
  return (grants ?? []).some((grant) => grant.resource === "store");
}

/**
 * Whether a code step has a `Features.files` grant; its `context.files`
 * calls then need the step bridge (ADR 0037).
 */
export function hasFilesGrant(
  grants: readonly { resource: string }[] | undefined,
): boolean {
  return (grants ?? []).some((grant) => grant.resource === "files");
}

/** Whether a code step's grants alone need the step bridge: work items, the store or Files. */
export function grantsServeStepBridge(
  grants: readonly { resource: string; scope?: string }[] | undefined,
): boolean {
  return (
    hasProjectWorkItemGrant(grants) ||
    hasStoreGrant(grants) ||
    hasFilesGrant(grants)
  );
}
