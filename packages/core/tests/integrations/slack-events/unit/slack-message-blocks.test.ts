import { describe, expect, test } from "bun:test";
import {
  SLACK_ANSWER_CUT_SUFFIX,
  SLACK_FALLBACK_TEXT_MAX_LENGTH,
  SLACK_SECTION_TEXT_MAX_LENGTH,
  cutSlackText,
  escapeSlackText,
  renderSlackMessage,
  type SlackBlock,
} from "@/integrations/slack-events/domain/slack-message-blocks";

const TASK_URL = "https://scarn.example/alice/demo/runs/tasks/t1";

const sectionTexts = (blocks: SlackBlock[]): string[] =>
  blocks.flatMap((block) =>
    block.type === "section" ? [block.text.text] : [],
  );

const contextTexts = (blocks: SlackBlock[]): string[] =>
  blocks.flatMap((block) =>
    block.type === "context" ? block.elements.map((each) => each.text) : [],
  );

describe("escapeSlackText", () => {
  test("escapes &, < and >, which neutralizes links and broadcasts", () => {
    expect(escapeSlackText("a & b <script>alert(1)</script>")).toBe(
      "a &amp; b &lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(escapeSlackText("<!channel> <!here> <@U123>")).toBe(
      "&lt;!channel&gt; &lt;!here&gt; &lt;@U123&gt;",
    );
  });
});

describe("cutSlackText", () => {
  test("keeps text that fits", () => {
    expect(cutSlackText("short", 100)).toBe("short");
  });

  test("cuts at the last paragraph that fits, with the suffix", () => {
    const first = "a".repeat(40);
    const second = "b".repeat(40);
    const cut = cutSlackText(`${first}\n\n${second}`, 70);
    expect(cut).toBe(`${first}\n\n${SLACK_ANSWER_CUT_SUFFIX}`);
    expect(cut.length).toBeLessThanOrEqual(70);
  });

  test("never cuts inside an escape", () => {
    const cut = cutSlackText("x".repeat(48) + "<".repeat(50), 80);
    expect(cut.length).toBeLessThanOrEqual(80);
    expect(cut.replace(`\n\n${SLACK_ANSWER_CUT_SUFFIX}`, "")).toMatch(
      /^x+(&lt;)*$/u,
    );
  });
});

describe("renderSlackMessage", () => {
  test("ack: On it, with a link to the Task", () => {
    const message = renderSlackMessage({
      kind: "ack",
      taskUrl: TASK_URL,
      waitingFor: null,
    });
    expect(sectionTexts(message.blocks)).toEqual(["On it"]);
    expect(contextTexts(message.blocks)).toEqual([`<${TASK_URL}|View task>`]);
    expect(message.text).toBe("On it\n\nView task");
  });

  test("ack: waiting for a named group", () => {
    const message = renderSlackMessage({
      kind: "ack",
      taskUrl: TASK_URL,
      waitingFor: { group: "worker-capacity" },
    });
    expect(sectionTexts(message.blocks)).toEqual([
      "Waiting for *worker-capacity*",
    ]);
  });

  test("ack without a public URL has no link", () => {
    const message = renderSlackMessage({
      kind: "ack",
      taskUrl: null,
      waitingFor: null,
    });
    expect(message.blocks).toEqual([
      { type: "section", text: { type: "mrkdwn", text: "On it" } },
    ]);
  });

  test("answer: the agent's text escaped, the branch and View run, no ✅", () => {
    const message = renderSlackMessage({
      kind: "answer",
      body: "Done <script>x</script> <!channel> @channel & <@U1>",
      branch: "scarn/fix-<it>",
      runUrl: TASK_URL,
    });
    const [body] = sectionTexts(message.blocks);
    expect(body).toBe(
      "Done &lt;script&gt;x&lt;/script&gt; &lt;!channel&gt; @channel &amp; &lt;@U1&gt;",
    );
    expect(JSON.stringify(message)).not.toContain("<!channel>");
    expect(JSON.stringify(message)).not.toContain("<script>");
    expect(JSON.stringify(message)).not.toContain("✅");
    expect(contextTexts(message.blocks)).toEqual([
      `Branch \`scarn/fix-&lt;it&gt;\`  ·  <${TASK_URL}|View run>`,
    ]);
  });

  test("answer: a long answer is cut per block and the fallback stays under 4,000", () => {
    const paragraph = "word ".repeat(199) + "end";
    const body = Array.from({ length: 10 }, () => paragraph).join("\n\n");
    const message = renderSlackMessage({
      kind: "answer",
      body,
      branch: null,
      runUrl: TASK_URL,
    });
    const [text] = sectionTexts(message.blocks);
    expect(text?.length).toBeLessThanOrEqual(SLACK_SECTION_TEXT_MAX_LENGTH);
    expect(text?.endsWith(`end\n\n${SLACK_ANSWER_CUT_SUFFIX}`)).toBe(true);
    expect(message.text.length).toBeLessThanOrEqual(
      SLACK_FALLBACK_TEXT_MAX_LENGTH,
    );
  });

  test("answer: a fallback past 4,000 escaped characters is cut", () => {
    const message = renderSlackMessage({
      kind: "answer",
      body: "<".repeat(2000),
      branch: null,
      runUrl: null,
    });
    expect(message.text.length).toBeLessThanOrEqual(
      SLACK_FALLBACK_TEXT_MAX_LENGTH,
    );
  });

  test("failed: ❌, the error class in words, View run and Retry; no message", () => {
    const message = renderSlackMessage({
      kind: "failed",
      error: { name: "Scarn.Timeout" },
      runUrl: TASK_URL,
      taskUrl: TASK_URL,
    });
    expect(sectionTexts(message.blocks)).toEqual(["❌ The run timed out."]);
    expect(contextTexts(message.blocks)).toEqual([
      `<${TASK_URL}|View run>  ·  <${TASK_URL}|Retry>`,
    ]);
    expect(
      sectionTexts(
        renderSlackMessage({
          kind: "failed",
          error: { name: "TypeError" },
          runUrl: null,
          taskUrl: null,
        }).blocks,
      ),
    ).toEqual(["❌ The run failed."]);
  });

  test("cancelled: Cancelled by name, escaped", () => {
    expect(
      sectionTexts(
        renderSlackMessage({ kind: "cancelled", by: "alice", taskUrl: null })
          .blocks,
      ),
    ).toEqual(["Cancelled by *alice*"]);
    expect(
      sectionTexts(
        renderSlackMessage({ kind: "cancelled", by: "<!here>", taskUrl: null })
          .blocks,
      ),
    ).toEqual(["Cancelled by *&lt;!here&gt;*"]);
    expect(
      sectionTexts(
        renderSlackMessage({ kind: "cancelled", by: null, taskUrl: null })
          .blocks,
      ),
    ).toEqual(["Cancelled in Scarn"]);
  });

  test("ephemeral: each refusal's text", () => {
    const text = (
      reason: Parameters<typeof renderSlackMessage>[0] & { kind: "ephemeral" },
    ) => renderSlackMessage(reason).text;
    expect(
      text({ kind: "ephemeral", reason: "channel_not_mapped", subject: null }),
    ).toBe(
      "@scarn isn't set up for this channel. A project admin can add it in Scarn → Settings → Integrations.",
    );
    expect(
      text({ kind: "ephemeral", reason: "empty_request", subject: null }),
    ).toBe("Tell me what to do after @scarn");
    expect(
      text({ kind: "ephemeral", reason: "environment_invalid", subject: "ci" }),
    ).toBe(
      "@scarn's environment ci is missing; a project admin can change it in Scarn",
    );
    expect(
      text({
        kind: "ephemeral",
        reason: "concurrency_group_full",
        subject: "worker-capacity",
      }),
    ).toBe("@scarn is busy: worker-capacity is full, try again shortly");
    expect(
      text({ kind: "ephemeral", reason: "chat_config_invalid", subject: null }),
    ).toContain("@scarn's settings");
  });
});
