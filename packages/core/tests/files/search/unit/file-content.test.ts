import { describe, expect, test } from "bun:test";
import {
  readStoredFileContentIndexRequest,
  readStoredFileContentIndexResult,
} from "@/files/search/contracts/file-content-index-stored";
import {
  FILE_CONTENT_INDEX_LIMITS,
  indexableText,
  isIndexableFile,
  tidySnippet,
} from "@/files/search/domain/file-content";
import request from "../fixtures/file-content-index-v1.json";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("which file content is indexed", () => {
  test.each([
    ["/notes.md", "text/markdown", true],
    ["/data.json", "application/json; charset=utf-8", true],
    ["/feed.atom", "application/atom+xml", true],
    ["/script.ts", "application/octet-stream", true],
    ["/photo.png", "image/png", false],
    ["/archive.zip", "application/zip", false],
    ["/blob", "application/octet-stream", false],
  ])("%s (%s) → %p", (path, contentType, indexable) => {
    expect(isIndexableFile({ path, contentType, sizeBytes: 10 })).toBe(
      indexable,
    );
  });

  test("leaves out text files over the size cap", () => {
    const file = { path: "/big.txt", contentType: "text/plain" };
    expect(
      isIndexableFile({
        ...file,
        sizeBytes: FILE_CONTENT_INDEX_LIMITS.maxFileSizeBytes,
      }),
    ).toBe(true);
    expect(
      isIndexableFile({
        ...file,
        sizeBytes: FILE_CONTENT_INDEX_LIMITS.maxFileSizeBytes + 1,
      }),
    ).toBe(false);
  });

  test("indexes UTF-8 text without a BOM, and refuses binary bytes", () => {
    expect(indexableText(bytes("\uFEFFhello wörld"))).toBe("hello wörld");
    expect(indexableText(new Uint8Array([0xff, 0xfe, 0x00]))).toBeNull();
    expect(indexableText(bytes("a\u0000b"))).toBeNull();
  });

  test("indexes only the first part of a long text", () => {
    const text = indexableText(
      bytes("a".repeat(FILE_CONTENT_INDEX_LIMITS.maxIndexedChars + 10)),
    );
    expect(text).toHaveLength(FILE_CONTENT_INDEX_LIMITS.maxIndexedChars);
  });

  test("puts a snippet on one short line", () => {
    expect(tidySnippet("  one\n two\t three ")).toBe("one two three");
    const long = tidySnippet("word ".repeat(100));
    expect(long).toHaveLength(FILE_CONTENT_INDEX_LIMITS.maxSnippetChars);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("stored content index request", () => {
  test("reads the v1 golden fixture", () => {
    expect(
      readStoredFileContentIndexRequest(1, { payloadJson: request }),
    ).toMatchObject({ success: true, value: request });
    expect(
      readStoredFileContentIndexResult(1, {
        resultJson: { outcome: "indexed" },
      }),
    ).toEqual({ success: true, value: { outcome: "indexed" } });
  });

  test("rejects unknown versions and bad ids", () => {
    expect(
      readStoredFileContentIndexRequest(2, { payloadJson: request }).success,
    ).toBe(false);
    expect(
      readStoredFileContentIndexRequest(1, {
        payloadJson: { ...request, fileId: "nope" },
      }).success,
    ).toBe(false);
  });
});
