/**
 * The immutable value behind a connector: its fields, its health-check op log and the builder methods
 * (`overrideCheck`, `disableCheck`, `enableCheck`, `addCheck`,
 * `disableAllChecks`, `withTools`). Every method returns a new frozen value
 * with the same fields; the check methods append one op to `overrides`,
 * which `resolveChecks` replays at compile time.
 *
 * With a tool catalog bound, the value's `tools` holds one tool reference per
 * catalog entry; `connectorCatalog` reads the catalog back.
 *
 * Every value remembers its origin, the value `defineConnector` returned, so
 * a connector derived with a builder method is still recognised as the same
 * connector (e.g. a catalog connector with a check disabled).
 */
import {
  isMcpToolCatalog,
  type McpTool,
  type McpToolCatalog,
} from "../steps/mcp-tool-catalog";
import {
  assertCheckInput,
  assertCheckPatch,
  deepFreeze,
  knownCheckNames,
  type McpCheckInput,
  type McpOp,
} from "./connector-checks";
import type { Connector } from "./define-connector";
import { AuthoringError } from "../pipelines/errors";

/** The part of a handle's state the builder methods read and extend. */
export type HandleState = {
  readonly overrides: readonly McpOp[];
};

/** How one kind of handle (today, a connector) is built. */
export type HandleKind<S extends HandleState> = {
  /** The owner in error messages, e.g. `defineConnector "acme"`. */
  readonly label: (state: S) => string;
  /** The authored checks, before the op log. */
  readonly checks: (state: S) => Readonly<Record<string, McpCheckInput>>;
  /** Every value of this kind is added here. */
  readonly registry: WeakSet<object>;
  /** Throws when this kind can't take a catalog (e.g. a connector with nothing to serve it). */
  readonly assertCanBindTools?: (state: S) => void;
  /** The tool reference for one catalog entry of `handle`. */
  readonly toolRef: (
    handle: object,
    catalogKey: string,
    tool: McpTool,
  ) => object;
};

type AnyHandleMethods = {
  overrideCheck(name: string, patch: object): object;
  disableCheck(name: string): object;
  enableCheck(name: string): object;
  addCheck(name: string, check: McpCheckInput): object;
  disableAllChecks(): object;
  withTools(catalog: McpToolCatalog): object;
};

const catalogs = new WeakMap<object, McpToolCatalog>();
const origins = new WeakMap<object, object>();
const builtIn = new WeakSet();
const connectors = new WeakSet();

/** The registry `defineConnector` values are added to. */
export const CONNECTOR_REGISTRY: WeakSet<object> = connectors;

/**
 * True for a value built by `defineConnector` or one of its builder methods.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied values
export function isConnector(value: unknown): value is Connector {
  return typeof value === "object" && value !== null && connectors.has(value);
}

/** The catalog bound to a connector, or `undefined` when there is none. */
export function connectorCatalog(handle: object): McpToolCatalog | undefined {
  return catalogs.get(handle);
}

/** The value `defineConnector` returned that `handle` was derived from (itself, if none). */
export function connectorOrigin(handle: object): object {
  return origins.get(handle) ?? handle;
}

/**
 * Marks a connector the SDK itself defines (the catalog's, and those the
 * library builds) and every connector derived from it. Push never sends
 * these as project connectors.
 */
export function markBuiltInConnector<T extends object>(handle: T): T {
  builtIn.add(connectorOrigin(handle));
  return handle;
}

/** True for a connector `markBuiltInConnector` marked, or one derived from it. */
export function isBuiltInConnector(handle: object): boolean {
  return builtIn.has(connectorOrigin(handle));
}

/**
 * Builds a frozen handle of `kind` from `state`, with `catalog` bound when
 * given. `origin` is the value it derives from; omitted, the new handle is
 * its own origin.
 */
export function createHandle<S extends HandleState>(
  kind: HandleKind<S>,
  state: S,
  catalog: McpToolCatalog | undefined,
  origin?: object,
): S & AnyHandleMethods {
  const label = kind.label(state);
  const known = (): Set<string> =>
    knownCheckNames(kind.checks(state), state.overrides);
  const assertKnown = (method: string, name: string): void => {
    const names = known();
    if (names.has(name)) return;
    throw new AuthoringError(
      "CONNECTOR_CHECK_UNKNOWN",
      `${label}.${method}: unknown health check "${name}". Known checks: ${names.size > 0 ? [...names].join(", ") : "(none)"}.`,
    );
  };
  const withOp = (op: McpOp): S & AnyHandleMethods =>
    createHandle(
      kind,
      {
        ...state,
        overrides: Object.freeze([...state.overrides, deepFreeze(op)]),
      },
      catalog,
      self(),
    );
  const self = (): object => origin ?? handle;
  const handle: S & AnyHandleMethods = {
    ...state,
    overrideCheck: (name, patch) => {
      assertKnown("overrideCheck", name);
      assertCheckPatch(label, name, patch);
      return withOp({ op: "override", name, patch: structuredClone(patch) });
    },
    disableCheck: (name) => {
      assertKnown("disableCheck", name);
      return withOp({ op: "disable", name });
    },
    enableCheck: (name) => {
      assertKnown("enableCheck", name);
      return withOp({ op: "enable", name });
    },
    addCheck: (name, check) => {
      assertCheckInput(label, name, check);
      if (known().has(name)) {
        throw new AuthoringError(
          "CONNECTOR_CHECK_DUPLICATE",
          `${label}.addCheck: health check "${name}" already exists; use overrideCheck to change it.`,
        );
      }
      return withOp({ op: "add", name, check: structuredClone(check) });
    },
    disableAllChecks: () => withOp({ op: "disableAll" }),
    withTools: (next) => {
      if (!isMcpToolCatalog(next)) {
        throw new AuthoringError(
          "CONNECTOR_CATALOG_INVALID",
          `${label}.withTools: expected a catalog from mcpToolCatalog().`,
        );
      }
      kind.assertCanBindTools?.(state);
      return createHandle(kind, state, next, self());
    },
  };
  if (catalog !== undefined) {
    const tools: Record<string, object> = {};
    for (const [key, tool] of Object.entries(catalog.tools)) {
      tools[key] = kind.toolRef(handle, key, tool);
    }
    Object.defineProperty(handle, "tools", {
      value: Object.freeze(tools),
      enumerable: true,
    });
    catalogs.set(handle, catalog);
  }
  if (origin !== undefined) origins.set(handle, origin);
  kind.registry.add(handle);
  return Object.freeze(handle);
}
