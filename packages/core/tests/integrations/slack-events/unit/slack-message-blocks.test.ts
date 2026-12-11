import { describe, expect, test } from "bun:test";
import {
  SLACK_ANSWER_CUT_SUFFIX,
  SLACK_FALLBACK_TEXT_MAX_LENGTH,
  SLACK_SECTION_TEXT_MAX_LENGTH,
  cutSlackText,
  escapeSlackText,
  renderSlackMessage,
  type SlackBlock,
  type SlackRunFailure,
} from "@/integrations/slack-events/domain/slack-message-blocks";

const RUN_URL = "https://scarn.example/alice/demo/runs/r1";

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
  test("run_reply: the reply escaped, with View run", () => {
    const message = renderSlackMessage({
      kind: "run_reply",
      reply: "Done <script>x</script> <!channel> @channel & <@U1>",
      runUrl: RUN_URL,
    });
    const [body] = sectionTexts(message.blocks);
    expect(body).toBe(
      "Done &lt;script&gt;x&lt;/script&gt; &lt;!channel&gt; @channel &amp; &lt;@U1&gt;",
    );
    expect(JSON.stringify(message)).not.toContain("<!channel>");
    expect(JSON.stringify(message)).not.toContain("<script>");
    expect(contextTexts(message.blocks)).toEqual([`<${RUN_URL}|View run>`]);
  });

  test("run_reply: a long reply is cut per block and the fallback stays under 4,000", () => {
    const paragraph = "word ".repeat(199) + "end";
    const reply = Array.from({ length: 10 }, () => paragraph).join("\n\n");
    const message = renderSlackMessage({
      kind: "run_reply",
      reply,
      runUrl: RUN_URL,
    });
    const [text] = sectionTexts(message.blocks);
    expect(text?.length).toBeLessThanOrEqual(SLACK_SECTION_TEXT_MAX_LENGTH);
    expect(text?.endsWith(`end\n\n${SLACK_ANSWER_CUT_SUFFIX}`)).toBe(true);
    expect(message.text.length).toBeLessThanOrEqual(
      SLACK_FALLBACK_TEXT_MAX_LENGTH,
    );
  });

  test("run_reply: a fallback past 4,000 escaped characters is cut", () => {
    const message = renderSlackMessage({
      kind: "run_reply",
      reply: "<".repeat(2000),
      runUrl: null,
    });
    expect(message.text.length).toBeLessThanOrEqual(
      SLACK_FALLBACK_TEXT_MAX_LENGTH,
    );
  });

  test("run_failed: ❌, the error class in words and View run; no message", () => {
    const message = renderSlackMessage({
      kind: "run_failed",
      failure: { name: "Scarn.Timeout" },
      runUrl: RUN_URL,
    });
    expect(sectionTexts(message.blocks)).toEqual(["❌ A step timed out."]);
    expect(contextTexts(message.blocks)).toEqual([`<${RUN_URL}|View run>`]);
    const failed = (failure: SlackRunFailure) =>
      sectionTexts(
        renderSlackMessage({ kind: "run_failed", failure, runUrl: null })
          .blocks,
      );
    expect(failed({ name: "Scarn.StepFailed" })).toEqual([
      "❌ A step failed.",
    ]);
    expect(failed({ name: "Triage.<NoOwner>" })).toEqual([
      "❌ The run failed: `Triage.&lt;NoOwner&gt;`",
    ]);
    expect(failed("no_reply")).toEqual(["❌ The pipeline returned no reply."]);
  });

  test("run_cancelled: Cancelled by name, escaped, with View run", () => {
    const cancelled = (by: string | null) =>
      renderSlackMessage({ kind: "run_cancelled", by, runUrl: RUN_URL });
    expect(sectionTexts(cancelled("alice").blocks)).toEqual([
      "Cancelled by *alice*",
    ]);
    expect(contextTexts(cancelled("alice").blocks)).toEqual([
      `<${RUN_URL}|View run>`,
    ]);
    expect(sectionTexts(cancelled("<!here>").blocks)).toEqual([
      "Cancelled by *&lt;!here&gt;*",
    ]);
    expect(sectionTexts(cancelled(null).blocks)).toEqual([
      "Cancelled in Scarn",
    ]);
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
    expect(text({ kind: "ephemeral", reason: "no_rule", subject: null })).toBe(
      "@scarn isn't set up to answer here yet. A project admin can add a `slack.mention` automation",
    );
    expect(
      text({ kind: "ephemeral", reason: "start_failed", subject: "answer" }),
    ).toBe(
      "@scarn couldn't start answer; a project admin can check the automation in Scarn",
    );
    expect(
      text({ kind: "ephemeral", reason: "thread_busy", subject: null }),
    ).toBe(
      "This thread already has 10 requests waiting; try again when they finish",
    );
  });

  test("run_ack: On it, with a link to the run", () => {
    const runUrl = RUN_URL;
    const message = renderSlackMessage({
      kind: "run_ack",
      held: false,
      runUrl,
    });
    expect(sectionTexts(message.blocks)).toEqual(["On it"]);
    expect(contextTexts(message.blocks)).toEqual([`<${runUrl}|View run>`]);
    expect(message.text).toBe("On it\n\nView run");
  });

  test("run_ack: a held run is queued, and has no link without a public URL", () => {
    const message = renderSlackMessage({
      kind: "run_ack",
      held: true,
      runUrl: null,
    });
    expect(sectionTexts(message.blocks)).toEqual([
      "Queued behind the previous request",
    ]);
    expect(contextTexts(message.blocks)).toEqual([]);
  });
});
