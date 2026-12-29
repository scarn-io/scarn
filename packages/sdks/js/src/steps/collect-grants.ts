import { GRANT } from "../brands";
import { AuthoringError } from "../pipelines/errors";
import type {
  AnyStepFeature,
  FilesGrant,
  Grant,
  StoreGrant,
} from "./step-features";

/**
 * The grants a step's features carry, at most one per resource, action, scope
 * and `keyPrefix`. Store grants are kept one per namespace: a `write`
 * covers a `read` of the same namespace, which is dropped. Files grants are
 * kept one per action and path.
 */
export function collectGrants(
  stepKey: string,
  features: readonly AnyStepFeature[],
): Grant[] {
  const grants: Grant[] = [];
  const seen = new Set<string>();
  const storeGrants = new Map<string, StoreGrant>();
  const filesGrants = new Map<string, FilesGrant>();
  for (const feature of features) {
    const grant = feature[GRANT];
    if (!grant) continue;
    if (grant.resource === "files") {
      const key = `${grant.action}:${grant.path}`;
      if (filesGrants.has(key)) {
        throw new AuthoringError(
          "STEP_GRANT_DUPLICATE",
          `Step "${stepKey}": more than one Features.files.${grant.action}({ path: ${JSON.stringify(grant.path)} }). Attach each files grant once.`,
        );
      }
      filesGrants.set(key, { ...grant });
      continue;
    }
    if (grant.resource === "store") {
      const held = storeGrants.get(grant.namespace);
      if (held?.action === grant.action) {
        throw new AuthoringError(
          "STEP_GRANT_DUPLICATE",
          `Step "${stepKey}": more than one Features.store.${grant.action}({ namespace: ${JSON.stringify(grant.namespace)} }). Attach each store grant once.`,
        );
      }
      if (held?.action !== "write") {
        storeGrants.set(grant.namespace, { ...grant });
      }
      continue;
    }
    const keyPrefix = "keyPrefix" in grant ? grant.keyPrefix : undefined;
    const key = `${grant.resource}:${grant.action}:${grant.scope}:${keyPrefix ?? ""}`;
    if (seen.has(key)) {
      const prefixText =
        keyPrefix === undefined
          ? ""
          : `, keyPrefix: ${JSON.stringify(keyPrefix)}`;
      throw new AuthoringError(
        "STEP_GRANT_DUPLICATE",
        `Step "${stepKey}": more than one Features.${grant.resource}s.${grant.action}({ scope: "${grant.scope}"${prefixText} }). Attach each work item grant once.`,
      );
    }
    seen.add(key);
    grants.push(
      "labels" in grant && grant.labels
        ? { ...grant, labels: [...grant.labels] }
        : { ...grant },
    );
  }
  return [...grants, ...storeGrants.values(), ...filesGrants.values()];
}
