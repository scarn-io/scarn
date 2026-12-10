import { describe, expect } from "bun:test";
import { readStoredConversationMessageExternalAuthor } from "@/conversations/conversation/contracts/conversation-message-author-stored";
import { concurrentTest } from "tests/utils";
import authorFixtures from "../fixtures/author-external.json";

describe("conversation_messages.author_external_json stored reader", () => {
  for (const fixture of authorFixtures) {
    concurrentTest(`reads the ${fixture.name} fixture`, () => {
      expect(
        readStoredConversationMessageExternalAuthor(fixture.authorExternalJson),
      ).toEqual({ success: true, value: fixture.expected });
    });
  }

  concurrentTest(
    "doesn't apply the write rules (a provider that isn't a slug, an untrimmed name)",
    () => {
      const stored = {
        provider: "Some Provider",
        id: "x",
        displayName: " Name\n",
      };
      expect(readStoredConversationMessageExternalAuthor(stored)).toEqual({
        success: true,
        value: stored,
      });
    },
  );
});
