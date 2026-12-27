import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import { abortable, OutboundRequestError } from "./guarded-fetch";

/**
 * Shapes an API response into a tool result's text (ADR 0040, decision 9):
 * at most 64 KiB, the status always included. JSON over the limit is shrunk
 * by structure, keeping top-level scalars and pagination fields and cutting
 * the largest array; other text is cut with its original size noted; other
 * content types are described, not shown.
 */

export const HTTP_RESULT_TEXT_LIMIT = 64 * 1024;
export const HTTP_ITEM_STRING_LIMIT = 2 * 1024;
export const HTTP_RESPONSE_READ_LIMIT = 1024 * 1024;

const PAGINATION_FIELDS = new Set([
  "next",
  "next_cursor",
  "cursor",
  "has_more",
  "page",
  "total",
  "links",
]);
const CURSOR_FIELDS = ["next_cursor", "cursor", "next"] as const;
const SHRINK_RESERVE = 1024;

export type ReadBody = { bytes: Uint8Array; size: number; complete: boolean };

/** Reads up to `limit` bytes of `response`'s body under `signal`. */
export const readResponseBody = async (
  response: Response,
  signal: AbortSignal,
  limit = HTTP_RESPONSE_READ_LIMIT,
): Promise<ReadBody> => {
  if (!response.body)
    return { bytes: new Uint8Array(), size: 0, complete: true };
  const declared = Number(response.headers.get("content-length"));
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        const bytes = Buffer.concat(chunks).subarray(0, limit);
        const size =
          Number.isFinite(declared) && declared > total ? declared : total;
        return { bytes, size, complete: false };
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof OutboundRequestError) throw error;
    throw new OutboundRequestError(
      signal.aborted ? "timeout" : "network",
      "Response failed",
    );
  }
  return { bytes: Buffer.concat(chunks), size: total, complete: true };
};

const byteLength = (text: string): number => Buffer.byteLength(text, "utf8");

export const formatSize = (bytes: number): string =>
  bytes < 1024
    ? `${String(bytes)} bytes`
    : `${String(Math.round((bytes / 1024) * 10) / 10)} KiB`;

/** The first `limit` bytes of `text`, never ending inside a character. */
const cutBytes = (text: string, limit: number): string =>
  Buffer.from(text, "utf8")
    .subarray(0, limit)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "");

const isTextType = (contentType: string): boolean =>
  contentType === "" ||
  contentType.startsWith("text/") ||
  /^application\/(?:json|xml|javascript|x-www-form-urlencoded|problem\+json|[\w.+-]*\+(?:json|xml))\b/u.test(
    contentType,
  );

const isJsonType = (contentType: string): boolean =>
  /^application\/(?:[\w.+-]*\+)?json\b/u.test(contentType);

const isRecord = (value: AnyJsonValue | undefined): value is AnyJsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const cutStrings = (value: AnyJsonValue): AnyJsonValue => {
  if (typeof value === "string") {
    return value.length > HTTP_ITEM_STRING_LIMIT
      ? `${value.slice(0, HTTP_ITEM_STRING_LIMIT)}…[cut ${String(value.length - HTTP_ITEM_STRING_LIMIT)} characters]`
      : value;
  }
  if (Array.isArray(value)) return value.map(cutStrings);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cutStrings(item)]),
    );
  }
  return value;
};

/** The largest array at the top level or one level down, by serialized size. */
const largestArray = (
  value: AnyJsonValue,
): { path: string[]; items: AnyJsonValue[] } | null => {
  if (Array.isArray(value)) return { path: [], items: value };
  if (!isRecord(value)) return null;
  let best: { path: string[]; items: AnyJsonValue[]; size: number } | null =
    null;
  const consider = (path: string[], candidate: AnyJsonValue) => {
    if (!Array.isArray(candidate)) return;
    const size = JSON.stringify(candidate).length;
    if (best === null || size > best.size)
      best = { path, items: candidate, size };
  };
  for (const [key, child] of Object.entries(value)) {
    consider([key], child);
    if (isRecord(child)) {
      for (const [inner, grandchild] of Object.entries(child)) {
        consider([key, inner], grandchild);
      }
    }
  }
  return best;
};

const cursorOf = (
  value: AnyJsonValue,
  linkHeader: string | null,
): string | null => {
  if (isRecord(value)) {
    for (const field of CURSOR_FIELDS) {
      const cursor = value[field];
      if (typeof cursor === "string" || typeof cursor === "number") {
        return `${field}=${JSON.stringify(cursor)}`;
      }
    }
    const links = value["links"];
    if (isRecord(links) && typeof links["next"] === "string") {
      return `links.next=${JSON.stringify(links["next"])}`;
    }
  }
  const next =
    linkHeader === null
      ? null
      : /<([^>]+)>\s*;\s*rel="?next"?/u.exec(linkHeader);
  return next?.[1] === undefined
    ? null
    : `the Link header's next page <${next[1]}>`;
};

const skeletonOf = (value: AnyJsonValue, path: string[]): AnyJsonValue => {
  if (path.length === 0) return [];
  if (!isRecord(value)) return value;
  const skeleton: AnyJsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === path[0]) {
      skeleton[key] = path.length === 1 ? [] : skeletonOf(child, path.slice(1));
    } else if (
      (!isRecord(child) && !Array.isArray(child)) ||
      PAGINATION_FIELDS.has(key)
    ) {
      skeleton[key] = child;
    }
  }
  return skeleton;
};

const placeItems = (
  skeleton: AnyJsonValue | undefined,
  path: string[],
  items: AnyJsonValue[],
): AnyJsonValue => {
  if (path.length === 0) return items;
  if (!isRecord(skeleton)) return skeleton ?? null;
  const [head = "", ...rest] = path;
  return { ...skeleton, [head]: placeItems(skeleton[head], rest, items) };
};

/** `value` shrunk to fit `limit` bytes of JSON plus its note, or null when it can't be. */
export const shrinkJson = (
  value: AnyJsonValue,
  limit: number,
  linkHeader: string | null,
): { json: string; note: string } | null => {
  const target = largestArray(value);
  if (target === null || target.items.length === 0) return null;
  const skeleton = skeletonOf(value, target.path);
  const budget = limit - byteLength(JSON.stringify(skeleton)) - SHRINK_RESERVE;
  const kept: AnyJsonValue[] = [];
  let used = 0;
  for (const item of target.items) {
    const cut = cutStrings(item);
    const size = byteLength(JSON.stringify(cut)) + 1;
    if (used + size > budget) break;
    kept.push(cut);
    used += size;
  }
  const where =
    target.path.length === 0 ? "the response" : `"${target.path.join(".")}"`;
  const last = kept.at(-1);
  const lastId =
    isRecord(last) &&
    (typeof last["id"] === "string" || typeof last["id"] === "number")
      ? `; the last kept item has id ${JSON.stringify(last["id"])}`
      : "";
  const cursor = cursorOf(value, linkHeader);
  const cursorNote =
    cursor === null
      ? ""
      : `; the response's cursor (${cursor}) skips the items left out`;
  const note = `[shrunk: kept ${String(kept.length)} of ${String(target.items.length)} items in ${where}${lastId}${cursorNote}; start after the last kept item or ask for a smaller page to see more]`;
  const json = JSON.stringify(placeItems(skeleton, target.path, kept));
  if (byteLength(json) + byteLength(note) + 1 > limit) return null;
  return { json, note };
};

export type ShapeInput = {
  contentType: string;
  body: ReadBody;
  linkHeader: string | null;
  redact: (text: string) => string;
  limit?: number;
};

/** The response body as tool-result text, with a note when it was shrunk, cut or left out. */
export const shapeResponseBody = (input: ShapeInput): string => {
  const limit = input.limit ?? HTTP_RESULT_TEXT_LIMIT;
  const contentType =
    input.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const { body } = input;
  if (body.size === 0) return "(empty body)";
  if (!isTextType(contentType)) {
    return `[${contentType} response of ${formatSize(body.size)}; not shown]`;
  }
  const text = input.redact(Buffer.from(body.bytes).toString("utf8"));
  if (body.complete && byteLength(text) <= limit) return text;
  if (body.complete && (isJsonType(contentType) || contentType === "")) {
    let parsed: AnyJsonValue | undefined;
    try {
      parsed = JSON.parse(text) as AnyJsonValue;
    } catch {
      parsed = undefined;
    }
    const shrunk =
      parsed === undefined ? null : shrinkJson(parsed, limit, input.linkHeader);
    if (shrunk !== null) return `${shrunk.json}\n${shrunk.note}`;
  }
  return `${cutBytes(text, limit)}\n[cut: showing the first ${formatSize(limit)} of ${formatSize(body.size)}]`;
};
