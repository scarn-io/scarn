/**
 * App-served launches (ADR 0043) through the relay, with fake repos, the
 * real HTTP adapter and a fake GitHub at the fetch boundary: a call on a
 * covered repo is signed with an installation token narrowed to that repo
 * and the operation's permission; an uncovered repo, an uninstall, a
 * missing permission and an inactive integration come back as readable
 * tool errors; tokens are cached until five minutes before they expire; and
 * the token never reaches a response or a log.
 */
import { afterEach, beforeEach, describe, expect, spyOn } from "bun:test";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { concurrentTest } from "tests/utils";
import {
  appRelay,
  COMMENT,
  HOUR_MS,
  INSTALLATION_ID,
  NOW,
  REPO,
} from "./github-app-relay-test-support";

describe("relayManagedMcpCall for an App-served launch", () => {
  concurrentTest(
    "signs a call on a covered repo with a token narrowed to that repo and permission",
    async () => {
      const relay = appRelay();

      const { status, text } = await relay.callTool(
        "create_issue_comment",
        COMMENT,
      );

      expect(status).toBe(200);
      expect(relay.toolText(text).isError).toBe(false);
      expect(relay.tokenEndpoint.mints).toEqual([
        {
          url: `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`,
          body: { repository_ids: [REPO.id], permissions: { issues: "write" } },
        },
      ]);
      expect(relay.api.sent).toHaveLength(1);
      const [sent] = relay.api.sent;
      expect(sent?.method).toBe("POST");
      expect(sent?.url).toBe(
        "https://api.github.com/repos/acme/widgets/issues/12/comments",
      );
      expect(sent?.headers.get("authorization")).toBe("Bearer ghs_secret_1");
      expect(sent?.headers.get("accept")).toBe("application/vnd.github+json");
      expect(sent?.headers.get("x-github-api-version")).toBe("2022-11-28");
      expect(JSON.parse(sent?.body ?? "")).toEqual({
        body: "Hello from the bot",
      });
      expect(relay.operations).toEqual(["leased", "released"]);
    },
  );

  concurrentTest(
    "never returns the token, even when GitHub echoes it",
    async () => {
      const relay = appRelay();

      const { text } = await relay.callTool("create_issue_comment", COMMENT);

      expect(text).not.toContain("ghs_secret");
      expect(relay.toolText(text).text).toContain("[redacted]");
    },
  );

  concurrentTest(
    "refuses a call on an uncovered repo with GITHUB_APP_REPO_NOT_COVERED",
    async () => {
      const relay = appRelay();

      const { status, text } = await relay.callTool("create_issue_comment", {
        ...COMMENT,
        repo: "secrets",
      });

      expect(status).toBe(200);
      const result = relay.toolText(text);
      expect(result.isError).toBe(true);
      expect(result.text).toStartWith("GITHUB_APP_REPO_NOT_COVERED:");
      expect(result.text).toContain("acme/secrets");
      expect(relay.tokenEndpoint.mints).toEqual([]);
      expect(relay.api.sent).toEqual([]);
    },
  );

  concurrentTest("an uninstall between calls fails the next call", async () => {
    const relay = appRelay();
    await relay.callTool("create_issue_comment", COMMENT);

    relay.integrations.list = [];
    const { text } = await relay.callTool("create_issue_comment", COMMENT);

    expect(relay.toolText(text).text).toStartWith(
      "GITHUB_APP_REPO_NOT_COVERED:",
    );
    expect(relay.api.sent).toHaveLength(1);
  });

  concurrentTest(
    "refuses a covering integration that isn't active",
    async () => {
      const relay = appRelay({
        integrations: (projectId) => [
          GitHubAppProjectIntegration.create({
            projectId,
            installationId: INSTALLATION_ID,
            scope: { repos: [REPO] },
          }).withSyncError("suspended", NOW),
        ],
      });

      const { text } = await relay.callTool("create_issue_comment", COMMENT);

      expect(relay.toolText(text).text).toStartWith(
        "GITHUB_APP_INSTALLATION_INACTIVE:",
      );
      expect(relay.tokenEndpoint.mints).toEqual([]);
    },
  );

  concurrentTest(
    "reuses a token per repo and permission, and mints again near expiry",
    async () => {
      const relay = appRelay();

      await relay.callTool("create_issue_comment", COMMENT);
      await relay.callTool("create_issue_comment", COMMENT);
      expect(relay.tokenEndpoint.mints).toHaveLength(1);

      await relay.callTool("get_issue", {
        owner: "acme",
        repo: "widgets",
        issue_number: 12,
      });
      expect(relay.tokenEndpoint.mints).toHaveLength(2);
      expect(relay.tokenEndpoint.mints[1]?.body).toEqual({
        repository_ids: [REPO.id],
        permissions: { issues: "read" },
      });

      relay.advance(HOUR_MS - 5 * 60 * 1000 - 1_000);
      await relay.callTool("create_issue_comment", COMMENT);
      expect(relay.tokenEndpoint.mints).toHaveLength(2);

      relay.advance(2_000);
      await relay.callTool("create_issue_comment", COMMENT);
      expect(relay.tokenEndpoint.mints).toHaveLength(3);
      expect(relay.api.sent.at(-1)?.headers.get("authorization")).toBe(
        "Bearer ghs_secret_3",
      );
    },
  );

  concurrentTest(
    "maps GitHub's 403 for a missing permission to GITHUB_APP_PERMISSION_MISSING",
    async () => {
      const relay = appRelay({
        respondApi: () =>
          new Response(
            JSON.stringify({
              message: "Resource not accessible by integration",
              status: "403",
            }),
            { status: 403, headers: { "content-type": "application/json" } },
          ),
      });

      const { text } = await relay.callTool("create_issue_comment", COMMENT);

      const result = relay.toolText(text);
      expect(result.isError).toBe(true);
      expect(result.text).toContain("GITHUB_APP_PERMISSION_MISSING:");
      expect(result.text).toContain("issues (write)");
    },
  );

  concurrentTest(
    "maps a 422 from the token endpoint to GITHUB_APP_PERMISSION_MISSING",
    async () => {
      const relay = appRelay({
        respondMint: () =>
          new Response(
            JSON.stringify({
              message: "The permissions requested are not granted",
            }),
            { status: 422, headers: { "content-type": "application/json" } },
          ),
      });

      const { text } = await relay.callTool("create_issue_comment", COMMENT);

      const result = relay.toolText(text);
      expect(result.text).toStartWith("GITHUB_APP_PERMISSION_MISSING:");
      expect(result.text).toContain("issues (write)");
      expect(relay.api.sent).toEqual([]);
    },
  );

  concurrentTest(
    "drops a token GitHub refuses and mints once more",
    async () => {
      let refusals = 1;
      const relay = appRelay({
        respondApi: () =>
          refusals-- > 0
            ? new Response("Bad credentials", { status: 401 })
            : new Response("{}", {
                status: 201,
                headers: { "content-type": "application/json" },
              }),
      });

      const { text } = await relay.callTool("create_issue_comment", COMMENT);

      expect(relay.toolText(text).isError).toBe(false);
      expect(relay.tokenEndpoint.mints).toHaveLength(2);
      expect(
        relay.api.sent.map((sent) => sent.headers.get("authorization")),
      ).toEqual(["Bearer ghs_secret_1", "Bearer ghs_secret_2"]);
    },
  );

  concurrentTest(
    "serves initialize and tools/list without minting",
    async () => {
      const relay = appRelay();

      const initialized = await relay.call({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      });
      const listed = await relay.call({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      });

      expect(initialized.status).toBe(200);
      const tools = (
        JSON.parse(listed.text) as { result: { tools: { name: string }[] } }
      ).result.tools.map((tool) => tool.name);
      expect(tools).toContain("create_issue_comment");
      expect(tools).toContain("create_check_run");
      expect(relay.tokenEndpoint.mints).toEqual([]);
      expect(relay.api.sent).toEqual([]);
    },
  );

  concurrentTest("refuses a batch holding a tools/call", async () => {
    const relay = appRelay();

    const { text } = await relay.call([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "create_issue_comment", arguments: COMMENT },
      },
    ]);

    expect(JSON.parse(text)).toMatchObject({ error: { code: -32600 } });
    expect(relay.tokenEndpoint.mints).toEqual([]);
  });
});

describe("App-served call logging", () => {
  const logged: string[] = [];
  const spies: { mockRestore: () => void }[] = [];
  beforeEach(() => {
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      spies.push(
        spyOn(console, method).mockImplementation((...args: unknown[]) => {
          logged.push(args.map(String).join(" "));
        }),
      );
    }
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    logged.length = 0;
  });

  concurrentTest("never logs the token", async () => {
    const relay = appRelay({
      respondApi: () =>
        new Response("oops ghs_secret_1", {
          status: 500,
          headers: { "content-type": "text/plain" },
        }),
    });

    const { text } = await relay.callTool("create_issue_comment", COMMENT);

    expect(text).not.toContain("ghs_secret");
    expect(logged.join("\n")).not.toContain("ghs_secret");
  });
});
