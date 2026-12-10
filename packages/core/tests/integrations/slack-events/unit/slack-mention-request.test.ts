import { describe, expect, test } from "bun:test";
import {
  parseSlackMentionRequest,
  slackMentionReferences,
  type SlackNames,
} from "@/integrations/slack-events/domain/slack-mention-request";

const BOT = "U0SCARN";

const names: SlackNames = {
  user: (id) => ({ U0ALICE: "alice" })[id] ?? null,
  channel: (id) => ({ C0ENG: "eng" })[id] ?? null,
};

const parse = (text: string) => parseSlackMentionRequest(text, BOT, names);

describe("parseSlackMentionRequest", () => {
  test("removes the bot's mention and trims", () => {
    expect(parse("<@U0SCARN>   what's failing?  ")).toBe("what's failing?");
    expect(parse("hey <@U0SCARN|scarn> look")).toBe("hey  look");
  });

  test("names other users, falling back to the raw id", () => {
    expect(parse("<@U0SCARN> ask <@U0ALICE> and <@U0BOB>")).toBe(
      "ask @alice and @U0BOB",
    );
  });

  test("names channels from the inline label, the lookup, or the raw id", () => {
    expect(parse("<@U0SCARN> see <#C0OPS|ops>, <#C0ENG> and <#C0OTHER|>")).toBe(
      "see #ops, #eng and #C0OTHER",
    );
  });

  test("turns links into their URL", () => {
    expect(
      parse(
        "<@U0SCARN> <https://example.com/a?b=1&amp;c=2|the doc> and <https://x.test>",
      ),
    ).toBe("https://example.com/a?b=1&c=2 and https://x.test");
  });

  test("unescapes &amp;, &lt; and &gt;", () => {
    expect(parse("<@U0SCARN> a &lt;b&gt; &amp;&amp; c")).toBe("a <b> && c");
    expect(parse("<@U0SCARN> &amp;lt;")).toBe("&lt;");
  });

  test("special mentions", () => {
    expect(parse("<@U0SCARN> <!here> help")).toBe("@here help");
  });

  test("a mention with nothing else is empty", () => {
    expect(parse("  <@U0SCARN>  ")).toBe("");
  });
});

describe("slackMentionReferences", () => {
  test("lists users and unnamed channels to look up, never the bot", () => {
    expect(
      slackMentionReferences(
        "<@U0SCARN> <@U0ALICE> <@U0ALICE> <@U0BOB|bob> <#C0ENG> <#C0OPS|ops>",
        BOT,
      ),
    ).toEqual({ userIds: ["U0ALICE"], channelIds: ["C0ENG"] });
  });
});
