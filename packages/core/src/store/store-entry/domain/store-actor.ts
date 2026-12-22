import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";

/** What a code step may do in one namespace. `write` implies `read`. */
export type StoreGrant = {
  action: "read" | "write";
  namespace: string;
};

export type StoreAction = StoreGrant["action"];

/**
 * Who is calling the store: a person (through the API or CLI), checked with
 * their own `store:read` / `store:write`; or a Task run's code step, which
 * needs both its step's grant on the namespace and the claiming user's
 * permission on the project, checked on every call (ADR 0036 decision 6).
 * The caller has already verified the run's claim.
 */
export type StoreActor =
  | { kind: "user"; userAuthz: UserAuthorizationService }
  | {
      kind: "taskRun";
      taskRunId: UuidV7;
      projectId: UuidV7;
      claimedByUserId: UuidV7 | null;
      grants: readonly StoreGrant[];
    };

/** True when `grants` cover `action` on `namespace`. */
export const storeGrantsCover = (
  grants: readonly StoreGrant[],
  action: StoreAction,
  namespace: string,
): boolean =>
  grants.some(
    (grant) =>
      grant.namespace === namespace &&
      (grant.action === action || grant.action === "write"),
  );
