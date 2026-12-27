import { describe, expect } from "bun:test";
import {
  HTTP_ITEM_STRING_LIMIT,
  readResponseBody,
  shapeResponseBody,
} from "@/connections/managed-mcp-connection/infra/http-mcp-response";
import { concurrentTest } from "tests/utils";

const LIMIT = 8 * 1024;

const shape = (
  contentType: string,
  text: string | Uint8Array,
  linkHeader: string | null = null,
) => {
  const bytes =
    typeof text === "string" ? new TextEncoder().encode(text) : text;
  return shapeResponseBody({
    contentType,
    body: { bytes, size: bytes.byteLength, complete: true },
    linkHeader,
    redact: (value) => value,
    limit: LIMIT,
  });
};

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `in_${String(index)}`,
    memo: "x".repeat(100),
  }));

describe("shapeResponseBody", () => {
  concurrentTest("returns a response under the limit as it came", () => {
    expect(shape("application/json", '{"a": 1}')).toBe('{"a": 1}');
  });

  concurrentTest(
    "shrinks JSON by structure, keeping pagination fields and naming the cursor",
    () => {
      const body = {
        object: "list",
        has_more: true,
        next_cursor: "cur_9",
        total: 500,
        links: { next: "/invoices?after=in_37" },
        meta: { region: "eu" },
        data: items(500),
      };
      const text = shape("application/json", JSON.stringify(body));
      const [json = "", note = ""] = text.split("\n");
      const parsed = JSON.parse(json) as typeof body;
      expect(parsed.object).toBe("list");
      expect(parsed.has_more).toBe(true);
      expect(parsed.next_cursor).toBe("cur_9");
      expect(parsed.total).toBe(500);
      expect(parsed.links).toEqual({ next: "/invoices?after=in_37" });
      expect(parsed.data.length).toBeGreaterThan(0);
      expect(parsed.data.length).toBeLessThan(500);
      expect(parsed.data[0]).toEqual(body.data[0]);
      expect(note).toContain(
        `kept ${String(parsed.data.length)} of 500 items in "data"`,
      );
      expect(note).toContain('next_cursor="cur_9"');
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(LIMIT);
    },
  );

  concurrentTest("names the Link header's next page as the cursor", () => {
    const text = shape(
      "application/json",
      JSON.stringify(items(500)),
      '<https://api.acme.com/v1/x?page=2>; rel="next"',
    );
    expect(text).toContain("of 500 items in the response");
    expect(text).toContain(
      "the Link header's next page <https://api.acme.com/v1/x?page=2>",
    );
  });

  concurrentTest("cuts long strings inside kept items", () => {
    const long = Array.from({ length: 10 }, (_, index) => ({
      id: index,
      text: "y".repeat(5000),
    }));
    const [json = ""] = shape("application/json", JSON.stringify(long)).split(
      "\n",
    );
    const parsed = JSON.parse(json) as { text: string }[];
    expect(parsed[0]?.text.startsWith("y".repeat(HTTP_ITEM_STRING_LIMIT))).toBe(
      true,
    );
    expect(parsed[0]?.text).toContain("[cut 2952 characters]");
  });

  concurrentTest("cuts text over the limit and notes the original size", () => {
    const text = shape("text/plain", "z".repeat(20_000));
    expect(text.startsWith("z".repeat(LIMIT))).toBe(true);
    expect(text).toContain("[cut: showing the first 8 KiB of 19.5 KiB]");
  });

  concurrentTest(
    "describes other content types instead of showing them",
    () => {
      expect(shape("image/png", new Uint8Array(2048))).toBe(
        "[image/png response of 2 KiB; not shown]",
      );
    },
  );

  concurrentTest("redacts before shaping", () => {
    const bytes = new TextEncoder().encode('{"echo":"sk_live_1"}');
    expect(
      shapeResponseBody({
        contentType: "application/json",
        body: { bytes, size: bytes.byteLength, complete: true },
        linkHeader: null,
        redact: (value) => value.replaceAll("sk_live_1", "[redacted]"),
      }),
    ).toBe('{"echo":"[redacted]"}');
  });
});

describe("readResponseBody", () => {
  concurrentTest("stops past the read limit and keeps the size", async () => {
    const body = await readResponseBody(
      new Response("a".repeat(5000)),
      new AbortController().signal,
      1000,
    );
    expect(body.complete).toBe(false);
    expect(body.bytes.byteLength).toBe(1000);
  });
});
