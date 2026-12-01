import { status, type Context } from "elysia";

const opaqueTag = (etag: string): string =>
  etag
    .trim()
    .replace(/^W\//, "")
    .replace(/^"(.*)"$/, "$1");

const candidateTags = (
  clientEtag: string | undefined,
  ifNoneMatch: string | null,
): string[] => [
  ...(clientEtag === undefined ? [] : [opaqueTag(clientEtag)]),
  ...(ifNoneMatch ?? "")
    .split(",")
    .map(opaqueTag)
    .filter((tag) => tag.length > 0),
];

/** A strong ETag for a JSON body: the quoted hex SHA-256 of its serialization. */
// eslint-disable-next-line local/no-unknown-parameter-type -- hashes any JSON-serializable body
export const jsonEtag = async (body: unknown): Promise<string> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(body)),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `"${hex}"`;
};

/** Whether the request's `If-None-Match` names `etag` (or is `*`). */
export const etagMatches = (etag: string, request: Request): boolean => {
  const held = candidateTags(undefined, request.headers.get("if-none-match"));
  return held.includes("*") || held.includes(opaqueTag(etag));
};

/**
 * Revalidation for a read route whose tag is known before its body: sets the
 * `ETag` header and `Cache-Control: private, no-cache` (shared caches never
 * store it; browsers revalidate every time), then returns an empty 304 when
 * the request already holds the tag, else `body`.
 *
 * Declare `304: z.null().optional()` in the route's `responseSchemas`.
 */
export const respondWithKnownEtag = <Body>(
  read: { etag: string; body: Body | null },
  set: Pick<Context["set"], "headers">,
) => {
  set.headers.etag = read.etag;
  set.headers["cache-control"] = "private, no-cache";
  return read.body === null ? status(304, null) : read.body;
};

/** `opaque` as a strong `ETag` header value. */
export const strongEtag = (opaque: string): string => `"${opaque}"`;

/**
 * Revalidation for a read route. Sets the body's `ETag` header and returns
 * the body, or returns an empty 304 when the client already holds it: when
 * `clientEtag` (a read body's `etag` field) or an `If-None-Match` header
 * names the same tag. Tags match with or without quotes or a `W/` prefix.
 *
 * Declare `304: z.null().optional()` in the route's `responseSchemas`.
 */
export const respondWithEtag = async <Body>(
  body: Body,
  {
    clientEtag,
    request,
    set,
  }: {
    clientEtag: string | undefined;
    request: Request;
    set: Pick<Context["set"], "headers">;
  },
) => {
  const etag = await jsonEtag(body);
  set.headers.etag = etag;
  const held = candidateTags(clientEtag, request.headers.get("if-none-match"));
  return held.includes(opaqueTag(etag)) ? status(304, null) : body;
};
