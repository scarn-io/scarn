/** How a file previews inline: as media, as rendered or highlighted text, or not at all. */
export type PreviewType =
  "image" | "video" | "markdown" | "json" | "code" | "none";

/** Text files larger than this show the "no preview" fallback instead. */
export const TEXT_PREVIEW_MAX_BYTES = 1024 * 1024;

const MARKDOWN_EXTENSIONS = new Set(["md", "markdown", "mdx"]);
const JSON_EXTENSIONS = new Set(["json", "jsonl", "ndjson", "geojson"]);
const CODE_EXTENSIONS = new Set([
  "txt",
  "log",
  "csv",
  "tsv",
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
  "js",
  "jsx",
  "mjs",
  "cjs",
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
  "cc",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "sql",
  "graphql",
  "proto",
  "diff",
  "patch",
]);

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};

const mediaTypeOf = (contentType: string | null | undefined): string =>
  (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/**
 * The preview for a file, from its artifact `kind`, then its content type,
 * then its name's extension. Text over `TEXT_PREVIEW_MAX_BYTES` has none.
 */
export const previewTypeOf = ({
  kind,
  name,
  contentType,
  sizeBytes,
}: {
  kind: string;
  name: string;
  contentType?: string | null;
  sizeBytes?: number | null;
}): PreviewType => {
  if (kind === "image" || kind === "video") return kind;
  if (kind !== "generic") return "none";
  const textType = textPreviewTypeOf(
    mediaTypeOf(contentType),
    extensionOf(name),
  );
  if (textType === "none") return "none";
  if (sizeBytes != null && sizeBytes > TEXT_PREVIEW_MAX_BYTES) return "none";
  return textType;
};

const textPreviewTypeOf = (
  mediaType: string,
  extension: string,
): PreviewType => {
  if (mediaType === "text/markdown" || MARKDOWN_EXTENSIONS.has(extension)) {
    return "markdown";
  }
  if (
    mediaType === "application/json" ||
    mediaType.endsWith("+json") ||
    JSON_EXTENSIONS.has(extension)
  ) {
    return "json";
  }
  if (mediaType.startsWith("text/") || CODE_EXTENSIONS.has(extension)) {
    return "code";
  }
  return "none";
};
