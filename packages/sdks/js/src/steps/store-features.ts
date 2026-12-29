/**
 * `Features.store.*`: one store grant per feature, naming the namespace of
 * the project's store a code step's `context.store` may use. Re-exported
 * through `Features`. Store grants are for code steps only; `defineStep`
 * rejects them.
 */
import { GRANT } from "../brands";
import { STORE_NAMESPACE_MAX_LENGTH, isStoreNamespace } from "./store-limits";
import type { StepFeature, StoreGrant } from "./step-features";
import { AuthoringError } from "../pipelines/errors";

/** A feature that grants a store action on one namespace. */
export type StoreFeature<TGrant extends StoreGrant = StoreGrant> = StepFeature<
  Record<never, never>,
  TGrant
> & { readonly [GRANT]: TGrant };

type StoreGrantOf<
  TAction extends StoreGrant["action"],
  TNamespace extends string,
> = {
  readonly resource: "store";
  readonly action: TAction;
  readonly namespace: TNamespace;
};

function storeFeature<
  TAction extends StoreGrant["action"],
  TNamespace extends string,
>(
  action: TAction,
  namespace: TNamespace,
): StoreFeature<StoreGrantOf<TAction, TNamespace>> {
  if (!isStoreNamespace(namespace)) {
    throw new AuthoringError(
      "STEP_STORE_NAMESPACE_INVALID",
      `Features.store.${action}({ namespace: ${JSON.stringify(namespace)} }): a namespace is 1–${String(STORE_NAMESPACE_MAX_LENGTH)} characters of a-z, 0-9, '.', '_', ':' or '-'.`,
    );
  }
  return {
    [GRANT]: { resource: "store", action, namespace },
    _promptAddition: "",
  };
}

/**
 * Store grants. Each gives a code step's `context.store` one namespace of
 * the project's store: `read` for `get` and `list`, `write` for those plus
 * `set`, `delete` and `apply`. Every call also needs the claiming user's
 * `store:read` or `store:write` on the project.
 */
export const store = {
  read: <const TNamespace extends string>({
    namespace,
  }: {
    namespace: TNamespace;
  }) => storeFeature("read", namespace),
  /** Implies `read` on the same namespace. */
  write: <const TNamespace extends string>({
    namespace,
  }: {
    namespace: TNamespace;
  }) => storeFeature("write", namespace),
} as const;
