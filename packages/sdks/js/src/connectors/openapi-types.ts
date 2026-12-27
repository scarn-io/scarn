/**
 * The OpenAPI importer's options and result (ADR 0040, decisions 20 to 24).
 */
import type { HttpOperation } from "./http-operations";

export type OpenApiImportOptions = {
  /** Keep only operations with one of these tags. */
  readonly tags?: readonly string[];
  /** Keep only these operations, by `operationId` or imported tool name. */
  readonly operationIds?: readonly string[];
  /** The server to use as `baseUrl`: its index in `servers` or its URL. */
  readonly server?: number | string;
  /** Resolves a relative server URL, e.g. the URL the spec was fetched from. */
  readonly specUrl?: string;
};

export type OpenApiDroppedKind =
  | "operation"
  | "parameter"
  | "request_body"
  | "callback"
  | "server"
  | "remote_ref"
  | "missing_ref"
  | "cyclic_ref"
  | "deep_schema";

/** Something the importer left out, and why. */
export type OpenApiDroppedItem = {
  readonly kind: OpenApiDroppedKind;
  /** Where: `"GET /pets"`, `"GET /pets query.limit"`, a `$ref`, a server URL. */
  readonly at: string;
  readonly reason: string;
};

/** A sign-in suggestion from the spec's `securitySchemes`. */
export type OpenApiAuthHint = {
  /** The scheme's key in `components.securitySchemes`. */
  readonly scheme: string;
  readonly type: "apiKey" | "bearer" | "basic" | "oauth2" | "other";
  readonly description: string;
  /** Header templates to set, such as `{ Authorization: "Bearer {token}" }`. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Query templates to set, such as `{ api_key: "{key}" }`. */
  readonly query?: Readonly<Record<string, string>>;
  /** The `{field}` the templates read. */
  readonly field?: string;
  /**
   * OAuth 2 settings from the `authorizationCode` flow (the only one a
   * connection can sign in with); the URLs are absent without that flow, and
   * scopes then list every flow's.
   */
  readonly oauth2?: {
    readonly authorizationUrl?: string;
    readonly tokenUrl?: string;
    readonly refreshUrl?: string;
    readonly scopes: readonly string[];
  };
};

export type OpenApiTagCount = { readonly name: string; readonly count: number };

export type OpenApiImport = {
  readonly ok: true;
  readonly baseUrl: string;
  readonly operations: HttpOperation[];
  readonly dropped: OpenApiDroppedItem[];
  readonly warnings: string[];
  readonly authHints: OpenApiAuthHint[];
  /** Every server URL in the spec, variables filled with their defaults. */
  readonly servers: string[];
  /** Tags across all of the spec's operations, before filtering. */
  readonly tags: OpenApiTagCount[];
};

export type OpenApiImportErrorCode =
  | "invalid_spec"
  | "swagger_2"
  | "no_server"
  | "needs_filter"
  | "too_many_operations"
  | "no_operations";

export type OpenApiImportError = {
  readonly ok: false;
  readonly code: OpenApiImportErrorCode;
  readonly message: string;
  /** Every operation count by tag (`"(untagged)"` for none), for a picker. */
  readonly tags: OpenApiTagCount[];
  readonly servers: string[];
  /** How many operations the spec (or the filter) selected. */
  readonly operationCount: number;
};

export type OpenApiImportResult = OpenApiImport | OpenApiImportError;
