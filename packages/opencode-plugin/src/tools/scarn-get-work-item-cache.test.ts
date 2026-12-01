import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { bodyOf, fakeFetch } from "./_shared/create-work-item-test-fetch";
import { RUN_CACHE_RELATIVE_DIR } from "./_shared/run-cache";
import { readBody } from "./_shared/run-cache-test-support";
import { workItemTestWorkspace } from "./_shared/work-item-test-workspace";
import { getWorkItem } from "./scarn-get-work-item";

describe("getWorkItem through the run cache", () => {
  test.concurrent(
    "a second read of an unchanged item revalidates with the etag and returns the cached body",
    async () => {
      const workspacePath = await workItemTestWorkspace();
      const body = JSON.stringify({ id: "item-self", title: "T" });
      const { fetch, calls } = fakeFetch(
        new Response(body, { headers: { etag: '"v1"' } }),
        new Response(null, { status: 304, headers: { etag: '"v1"' } }),
      );

      const first = await getWorkItem({}, workspacePath, fetch);
      const second = await getWorkItem({}, workspacePath, fetch);

      const fetchedAt = /^Fetched (\S+)$/.exec(first.split("\n")[0] ?? "")?.[1];
      expect(fetchedAt).toBeDefined();
      expect(second.split("\n")[0]).toBe(`Unchanged since ${fetchedAt ?? ""}`);
      expect(readBody(second)).toBe(readBody(first));
      expect(bodyOf(calls[0])).toEqual({
        claimToken: "claim-1",
        workItemId: "item-self",
      });
      expect(bodyOf(calls[1])).toEqual({
        claimToken: "claim-1",
        workItemId: "item-self",
        etag: '"v1"',
      });
    },
  );

  test.concurrent(
    "keeps the claim token, API URL and work item URLs out of the cache",
    async () => {
      const workspacePath = await workItemTestWorkspace({
        workItemLinks: {
          appBaseUrl: "https://app.test",
          projectPath: "acme/web",
        },
      });
      const { fetch } = fakeFetch(
        new Response(JSON.stringify({ id: "item-self" }), {
          headers: { etag: '"v1"' },
        }),
      );

      await getWorkItem({}, workspacePath, fetch);

      const cacheDir = path.join(workspacePath, RUN_CACHE_RELATIVE_DIR);
      const files = (await readdir(cacheDir, { recursive: true })).filter(
        (name) => name.endsWith(".json"),
      );
      expect(files).toHaveLength(1);
      const stored = await readFile(
        path.join(cacheDir, files[0] ?? ""),
        "utf8",
      );
      expect(files[0]).toStartWith("scarn-get-work-item/");
      expect(stored).not.toContain("claim-1");
      expect(stored).not.toContain("api.test");
      expect(stored).not.toContain("app.test");
    },
  );

  test.concurrent(
    "serves a cached copy as stale when the API cannot be reached",
    async () => {
      const workspacePath = await workItemTestWorkspace();
      const body = JSON.stringify({ id: "item-self", title: "T" });
      const { fetch } = fakeFetch(
        new Response(body, { headers: { etag: '"v1"' } }),
        new Error("connection lost"),
        new Response("down", { status: 503 }),
      );

      const first = await getWorkItem({}, workspacePath, fetch);
      const fetchedAt = first.split("\n")[0]?.replace("Fetched ", "");
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const output = await getWorkItem({}, workspacePath, fetch);
        expect(output.split("\n")[0]).toBe(
          `May be stale: fetched ${fetchedAt ?? ""}, the API could not be reached`,
        );
        expect(readBody(output)).toBe(readBody(first));
      }
    },
  );

  test.concurrent(
    "returns a refusal instead of a cached copy when the API answers 4xx",
    async () => {
      const workspacePath = await workItemTestWorkspace();
      const { fetch } = fakeFetch(
        new Response(JSON.stringify({ id: "item-self" }), {
          headers: { etag: '"v1"' },
        }),
        new Response("lease expired", { status: 409 }),
      );

      await getWorkItem({}, workspacePath, fetch);

      expect(await getWorkItem({}, workspacePath, fetch)).toBe(
        "Reading the work item failed (HTTP 409): lease expired",
      );
    },
  );
});
