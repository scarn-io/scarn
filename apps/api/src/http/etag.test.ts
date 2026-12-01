import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { z } from "zod";
import { jsonEtag, respondWithEtag } from "./etag";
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
