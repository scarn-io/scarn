/**
 * Tool and parameter names for imported OpenAPI operations (decision 22):
 * `operationId` in snake_case, or the method and path, unique and at most
 * 64 characters.
 */
import { HTTP_PARAM_NAME_PATTERN } from "./http-urls";

const MAX_NAME_LENGTH = 64;

/** `listInvoices`, `list-invoices` and `invoices.list` as snake_case. */
export function snakeCaseName(text: string): string {
  const snake = text
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
  if (snake === "") return "";
  return /^[a-z]/u.test(snake) ? snake : `op_${snake}`;
}

/** `GET /invoices/{invoiceId}` as `get_invoices_by_invoice_id`. */
export function methodPathName(method: string, path: string): string {
  const parts = path
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) =>
      segment.replace(/\{([^{}]*)\}/gu, (_match, name: string) => `by_${name}`),
    );
  return snakeCaseName([method.toLowerCase(), ...parts].join("_"));
}

function truncate(name: string, length: number): string {
  return name.slice(0, length).replace(/_+$/u, "");
}

/** Hands out unique tool names, adding `_2`, `_3`… on collisions. */
export class ToolNamer {
  private readonly taken = new Set<string>();

  name(operationId: string | undefined, method: string, path: string): string {
    const fromId = operationId === undefined ? "" : snakeCaseName(operationId);
    const base = truncate(
      fromId === "" ? methodPathName(method, path) : fromId,
      MAX_NAME_LENGTH,
    );
    let name = base === "" ? "operation" : base;
    for (let suffix = 2; this.taken.has(name); suffix += 1) {
      const tail = `_${String(suffix)}`;
      name = `${truncate(base, MAX_NAME_LENGTH - tail.length)}${tail}`;
    }
    this.taken.add(name);
    return name;
  }
}

/**
 * A path parameter name the operation format accepts: `name` itself when
 * valid and free, else a sanitized name with a numeric suffix if needed.
 */
export function pathParamName(
  name: string,
  taken: ReadonlySet<string>,
): string {
  const isFree = (candidate: string) =>
    HTTP_PARAM_NAME_PATTERN.test(candidate) &&
    !taken.has(candidate) &&
    candidate !== "body";
  if (isFree(name)) return name;
  let clean = name.replace(/[^A-Za-z0-9_]+/gu, "_").slice(0, 60);
  if (!/^[A-Za-z_]/u.test(clean)) clean = `_${clean}`;
  if (isFree(clean)) return clean;
  let suffix = 2;
  while (!isFree(`${clean}_${String(suffix)}`)) suffix += 1;
  return `${clean}_${String(suffix)}`;
}
