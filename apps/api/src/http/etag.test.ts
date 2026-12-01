import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { z } from "zod";
import {
  etagMatches,
  jsonEtag,
  respondWithEtag,
  respondWithKnownEtag,
  strongEtag,
} from "./etag";
import { responseSchemas } from "./response-schemas";

const readSchema = z.object({ title: z.string(), count: z.number() });

const buildApp = (current: () => z.infer<typeof readSchema>) =>
  new Elysia().post(
    "/reads",
    {
      body: z.object({ etag: z.string().optional() }),
      response: responseSchemas({ 200: readSchema, 304: z.null().optional() }),
    },
    async ({ body, request, set }) =>
      respondWithEtag(current(), { clientEtag: body.etag, request, set }),
  );

const post = (
  app: ReturnType<typeof buildApp>,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) =>
  app.handle(
    new Request("http://localhost/reads", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );

describe("respondWithEtag", () => {
  test("returns the body with a quoted SHA-256 ETag of it", async () => {
    const read = { title: "Plan", count: 1 };
    const response = await post(
      buildApp(() => read),
      {},
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(read);
    const etag = response.headers.get("etag");
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(etag).toBe(await jsonEtag(read));
  });

  test("answers 304 with no body when the body's etag matches", async () => {
    const app = buildApp(() => ({ title: "Plan", count: 1 }));
    const etag = (await post(app, {})).headers.get("etag") ?? "";

    const quoted = await post(app, { etag });
    expect(quoted.status).toBe(304);
    expect(await quoted.text()).toBe("");
    expect(quoted.headers.get("etag")).toBe(etag);

    const bare = await post(app, { etag: etag.slice(1, -1) });
    expect(bare.status).toBe(304);
  });

  test("honours If-None-Match", async () => {
    const app = buildApp(() => ({ title: "Plan", count: 1 }));
    const etag = (await post(app, {})).headers.get("etag") ?? "";

    const response = await post(
      app,
      {},
      { "if-none-match": `"stale", ${etag}` },
    );
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  });

  test("returns the new body and ETag once the read changes", async () => {
    let count = 1;
    const app = buildApp(() => ({ title: "Plan", count }));
    const first = (await post(app, {})).headers.get("etag") ?? "";
    count = 2;

    const response = await post(app, { etag: first });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: "Plan", count: 2 });
    const next = response.headers.get("etag");
    expect(next).not.toBe(first);
    expect(next).toBe(await jsonEtag({ title: "Plan", count: 2 }));
  });
});

describe("respondWithKnownEtag", () => {
  const tagFor = (version: number) => strongEtag(`v1-${String(version)}`);

  const buildKnownApp = (current: () => number) =>
    new Elysia().get(
      "/runs",
      {
        response: responseSchemas({
          200: readSchema,
          304: z.null().optional(),
        }),
      },
      ({ request, set }) => {
        const etag = tagFor(current());
        return respondWithKnownEtag(
          {
            etag,
            body: etagMatches(etag, request)
              ? null
              : { title: "Plan", count: current() },
          },
          set,
        );
      },
    );

  const get = (
    app: ReturnType<typeof buildKnownApp>,
    headers: Record<string, string> = {},
  ) => app.handle(new Request("http://localhost/runs", { headers }));

  test("returns the body with the tag and a revalidate-always cache policy", async () => {
    const response = await get(buildKnownApp(() => 1));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: "Plan", count: 1 });
    expect(response.headers.get("etag")).toBe('"v1-1"');
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
  });

  test("answers 304 with no body while If-None-Match holds the tag", async () => {
    const app = buildKnownApp(() => 1);

    for (const held of ['"v1-1"', "v1-1", 'W/"v1-1"', '"old", "v1-1"', "*"]) {
      const response = await get(app, { "if-none-match": held });
      expect(response.status).toBe(304);
      expect(await response.text()).toBe("");
      expect(response.headers.get("etag")).toBe('"v1-1"');
      expect(response.headers.get("cache-control")).toBe("private, no-cache");
    }
  });

  test("returns the new body and tag once the version changes", async () => {
    let version = 1;
    const app = buildKnownApp(() => version);
    version = 2;

    const response = await get(app, { "if-none-match": '"v1-1"' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: "Plan", count: 2 });
    expect(response.headers.get("etag")).toBe('"v1-2"');
  });
});

describe("etagMatches", () => {
  const request = (ifNoneMatch?: string) =>
    new Request("http://localhost/", {
      headers:
        ifNoneMatch === undefined ? {} : { "if-none-match": ifNoneMatch },
    });

  test("is false without If-None-Match and for other tags", () => {
    expect(etagMatches('"a"', request())).toBe(false);
    expect(etagMatches('"a"', request('"b", W/"c"'))).toBe(false);
  });

  test("ignores quotes and a W/ prefix on either side", () => {
    expect(etagMatches('"a"', request("a"))).toBe(true);
    expect(etagMatches("a", request('W/"a"'))).toBe(true);
  });
});
