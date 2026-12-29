/**
 * The SDK's error base classes. Every error the SDK throws on purpose extends
 * `ScarnError`, so callers can tell it from a bug and branch on its `code`.
 * A plain `Error` from the SDK means a bug.
 */

export class ScarnError extends Error {
  /** A machine-readable code, such as `SCARN_ENVIRONMENT_NOT_FOUND`. */
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ScarnError";
    this.code = code;
  }
}

/** One per-path validation error the API reports with a rejection. */
export type ScarnApiIssue = {
  readonly path: string;
  readonly message: string;
  readonly code?: string | undefined;
  readonly hint?: string | undefined;
};

/** The problem body the API sends with a rejected request. */
export type ScarnApiErrorBody = {
  readonly title?: string | undefined;
  readonly detail?: string | undefined;
  readonly code?: string | undefined;
  readonly status?: number | undefined;
  readonly meta?: { readonly [key: string]: unknown } | undefined;
  readonly errors?: unknown;
};

/** The code of a rejection whose body names none. */
export const API_ERROR_CODE = "API_ERROR";

/**
 * Thrown by the SDK's API clients when the API rejects a request. `code` is
 * the body's code (or `API_ERROR`), `status` the HTTP status, `issues` the
 * per-path validation errors of a rejected document and `meta` the body's
 * extra details (for example `heldBy` of `Scarn.ConcurrencyGroupFull`).
 */
export class ScarnApiError extends ScarnError {
  readonly status: number;
  readonly issues: readonly ScarnApiIssue[];
  readonly meta: { readonly [key: string]: unknown };

  constructor(input: {
    body: ScarnApiErrorBody;
    status: number | undefined;
    issues?: readonly ScarnApiIssue[];
  }) {
    const { body } = input;
    super(
      body.code ?? API_ERROR_CODE,
      body.detail ?? body.title ?? JSON.stringify(body),
    );
    this.name = "ScarnApiError";
    this.status = body.status ?? input.status ?? 0;
    this.issues = input.issues ?? [];
    this.meta = body.meta ?? {};
  }
}
