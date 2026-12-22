/**
 * Which project files content search indexes, and the text it indexes.
 * A file is indexed when it looks like text (by content type, or by
 * extension when the type is generic) and is at most
 * {@link FILE_CONTENT_INDEX_LIMITS.maxFileSizeBytes}; its bytes must decode
 * as UTF-8 without NUL characters. Only the first
 * {@link FILE_CONTENT_INDEX_LIMITS.maxIndexedChars} characters are indexed,
 * which keeps the `tsvector` under Postgres's 1 MiB limit.
 */

export const FILE_CONTENT_INDEX_LIMITS = {
  maxFileSizeBytes: 1024 * 1024,
  maxIndexedChars: 256 * 1024,
  maxSnippetChars: 200,
} as const;

const TEXT_CONTENT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/x-ndjson",
  "application/xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/sql",
  "application/graphql",
  "application/x-sh",
  "image/svg+xml",
]);

const GENERIC_CONTENT_TYPES = new Set(["", "application/octet-stream"]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "mdx",
  "rst",
  "adoc",
  "csv",
  "tsv",
  "log",
  "json",
  "jsonl",
  "ndjson",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "env",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "svg",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "sql",
  "graphql",
  "tf",
  "lua",
]);

const mediaTypeOf = (contentType: string): string =>
  contentType.split(";")[0]?.trim().toLowerCase() ?? "";

const extensionOf = (path: string): string | null => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : null;
};

/** Whether a file of `contentType` reads as text. */
export const isTextContentType = (contentType: string): boolean => {
  const base = mediaTypeOf(contentType);
  return (
    base.startsWith("text/") ||
    TEXT_CONTENT_TYPES.has(base) ||
    base.endsWith("+json") ||
    base.endsWith("+xml")
  );
};

/** Whether the file's content is indexed, before its bytes are read. */
export const isIndexableFile = (file: {
  path: string;
  contentType: string;
  sizeBytes: number;
}): boolean => {
  if (file.sizeBytes > FILE_CONTENT_INDEX_LIMITS.maxFileSizeBytes) {
    return false;
  }
  if (isTextContentType(file.contentType)) {
    return true;
  }
  const extension = extensionOf(file.path);
  return (
    GENERIC_CONTENT_TYPES.has(mediaTypeOf(file.contentType)) &&
    extension !== null &&
    TEXT_EXTENSIONS.has(extension)
  );
};

/**
 * The text to index from a file's bytes, or null when they aren't text:
 * not UTF-8, or holding a NUL. A leading byte-order mark is dropped.
 */
export const indexableText = (bytes: Uint8Array): string | null => {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (text.includes("\u0000")) {
    return null;
  }
  const head = text.slice(0, FILE_CONTENT_INDEX_LIMITS.maxIndexedChars);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
};

/** A snippet on one line, at most {@link FILE_CONTENT_INDEX_LIMITS.maxSnippetChars}. */
export const tidySnippet = (headline: string): string => {
  const oneLine = headline.replace(/\s+/g, " ").trim();
  return oneLine.length > FILE_CONTENT_INDEX_LIMITS.maxSnippetChars
    ? `${oneLine.slice(0, FILE_CONTENT_INDEX_LIMITS.maxSnippetChars - 1)}…`
    : oneLine;
};
