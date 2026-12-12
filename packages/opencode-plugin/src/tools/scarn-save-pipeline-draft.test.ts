import { describe, expect, test } from "bun:test";
import { workItemTestWorkspace } from "./_shared/work-item-test-workspace";
import {
  NO_PIPELINE_DRAFT_API_MESSAGE,
  NO_PIPELINE_DRAFT_GRANT_MESSAGE,
  NOT_A_CHAT_DRAFT_MESSAGE,
  savePipelineDraft,
} from "./scarn-save-pipeline-draft";

type Call = { url: string; init: RequestInit | undefined };

function fakeFetch(response: Response): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(response);
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const PIPELINE_DRAFT_GRANT = {
  resource: "pipelineDraft",
  action: "create",
  scope: "project",
};

const builderChat = (overrides: Record<string, unknown> = {}) =>
  workItemTestWorkspace({
    workItemId: null,
    grants: [PIPELINE_DRAFT_GRANT],
    conversationId: "conversation-1",
    ...overrides,
  });

const bundle = {
  steps: [{ key: "triage", name: "Triage", base: null }],
  pipeline: { base: 2, document: { key: "triage-pipeline" } },
};

const drafted = (overrides: Record<string, unknown> = {}) => ({
  id: "id-1",
  key: "triage-pipeline",
  versionId: "version-1",
  version: 3,
  status: "draft",
  base: 2,
  saved: true,
  ...overrides,
});

const problem = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify({ type: "about:blank", status, ...body }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });

describe("savePipelineDraft", () => {
  test.concurrent(
    "posts the claim token and bundle, then lists what was saved",
    async () => {
      const directory = await builderChat();
      const { fetch, calls } = fakeFetch(
        Response.json({
          steps: [
            {
              key: "triage",
              id: "step-1",
              version: 1,
              status: "draft",
              base: null,
              saved: true,
            },
          ],
          pipeline: drafted(),
          automation: null,
          warnings: [],
        }),
      );

      const output = await savePipelineDraft(bundle, directory, fetch);

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "http://api.test/api/task-runs/task-run-1/pipeline-drafts",
      );
      expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({
        claimToken: "claim-1",
        ...bundle,
      });
      expect(output).toBe(
        [
          "Saved as drafts. Nothing runs until a person saves them in the builder.",
          "- step triage: v1 draft (new), saved",
          "- pipeline triage-pipeline: v3 draft (edits v2), saved",
        ].join("\n"),
      );
    },
  );

  test.concurrent(
    "says when nothing changed and lists each warning",
    async () => {
      const directory = await builderChat();
      const { fetch } = fakeFetch(
        Response.json({
          steps: [],
          pipeline: drafted({ saved: false }),
          automation: null,
          warnings: [
            "/nodes/fix: step fix has side effects but no decision wait gates it",
          ],
        }),
      );

      const output = await savePipelineDraft(
        { steps: [], pipeline: bundle.pipeline },
        directory,
        fetch,
      );

      expect(output).toBe(
        [
          "Unchanged: this content was already the latest draft.",
          "- pipeline triage-pipeline: v3 draft (edits v2), unchanged",
          "Warnings (they don't block saving):",
          "- /nodes/fix: step fix has side effects but no decision wait gates it",
        ].join("\n"),
      );
    },
  );

  test.concurrent(
    "returns a key clash's detail and meta instead of throwing",
    async () => {
      const directory = await builderChat();
      const { fetch } = fakeFetch(
        problem(409, {
          title: "Conflict",
          code: "BUILDER_BUNDLE_PIPELINE_EXISTS",
          detail:
            "A pipeline called triage-pipeline already exists. Rename this one, or edit the existing one?",
          meta: { kind: "pipeline", key: "triage-pipeline" },
        }),
      );

      const output = await savePipelineDraft(bundle, directory, fetch);

      expect(output).toBe(
        [
          "Saving the drafts failed (HTTP 409 BUILDER_BUNDLE_PIPELINE_EXISTS): A pipeline called triage-pipeline already exists. Rename this one, or edit the existing one?",
          'Details: {"kind":"pipeline","key":"triage-pipeline"}',
          "Nothing was saved.",
        ].join("\n"),
      );
    },
  );

  test.concurrent("returns a validation error's issues", async () => {
    const directory = await builderChat();
    const { fetch } = fakeFetch(
      problem(422, {
        title: "Unprocessable Entity",
        code: "PIPELINE_DOCUMENT_INVALID",
        detail: "Pipeline document is invalid",
        errors: [{ path: "/start", message: "is required" }],
      }),
    );

    const output = await savePipelineDraft(bundle, directory, fetch);

    expect(output).toBe(
      [
        "Saving the drafts failed (HTTP 422 PIPELINE_DOCUMENT_INVALID): Pipeline document is invalid",
        "- /start: is required",
        "Nothing was saved.",
      ].join("\n"),
    );
  });

  test.concurrent("returns a fetch failure as text", async () => {
    const directory = await builderChat();
    const failing = (() =>
      Promise.reject(
        new Error("connection refused"),
      )) as unknown as typeof fetch;

    expect(await savePipelineDraft(bundle, directory, failing)).toBe(
      "Saving the drafts failed: connection refused",
    );
  });

  test.concurrent(
    "refuses without the grant, outside a chat, without API access or with bad input",
    async () => {
      const { fetch, calls } = fakeFetch(Response.json({}));

      expect(
        await savePipelineDraft(
          bundle,
          await builderChat({ grants: [] }),
          fetch,
        ),
      ).toBe(NO_PIPELINE_DRAFT_GRANT_MESSAGE);
      expect(
        await savePipelineDraft(
          bundle,
          await builderChat({ conversationId: null }),
          fetch,
        ),
      ).toBe(NOT_A_CHAT_DRAFT_MESSAGE);
      expect(
        await savePipelineDraft(
          bundle,
          await builderChat({ api: null }),
          fetch,
        ),
      ).toBe(NO_PIPELINE_DRAFT_API_MESSAGE);
      expect(
        await savePipelineDraft({ steps: "x" }, await builderChat(), fetch),
      ).toContain("Invalid input: `steps`");
      expect(calls).toHaveLength(0);
    },
  );
});
