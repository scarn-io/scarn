import { describe, expect, test } from "bun:test";
import {
  CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION,
  readStoredChatDefaults,
} from "@/conversations/chat-config/contracts/chat-config-stored";
import { chatConfigLayerInputSchema } from "@/conversations/chat-config/contracts/chat-config";
import v1Fixture from "../fixtures/v1.json";
import v1PartialFixture from "../fixtures/v1-partial.json";

describe("project chat defaults stored read", () => {
  test.each([
    ["v1", v1Fixture],
    ["v1-partial", v1PartialFixture],
  ])("reads the %s fixture as stored", (_name, fixture) => {
    const read = readStoredChatDefaults(fixture.schemaVersion, fixture);
    if (!read.success) throw new Error(read.reason);
    expect<object | null>(read.value).toEqual(fixture.chatDefaultsJson);
  });

  test("the v1 fixture is valid input today", () => {
    expect(
      chatConfigLayerInputSchema.safeParse(v1Fixture.chatDefaultsJson).success,
    ).toBe(true);
  });

  test("reads a null column as built-in defaults", () => {
    expect(readStoredChatDefaults(1, { chatDefaultsJson: null })).toEqual({
      success: true,
      value: null,
    });
  });

  test("does not reapply write rules", () => {
    const read = readStoredChatDefaults(1, {
      chatDefaultsJson: {
        environment: { name: "Retired Name" },
        concurrency: { limit: { max: 0, waiting: 0 }, group: null },
        features: {
          workItems: [{ resource: "workItem", action: "read", scope: "self" }],
        },
      },
    });
    expect(read.success).toBe(true);
  });

  test("reads unknown credentials as inherited and strips unknown keys", () => {
    const read = readStoredChatDefaults(1, {
      chatDefaultsJson: {
        git: { baseBranch: "main", gitCredentials: "always" },
        retired: true,
      },
    });
    expect(read).toEqual({
      success: true,
      value: { git: { baseBranch: "main" } },
    });
  });

  test("rejects an unknown schema version", () => {
    const read = readStoredChatDefaults(
      CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION + 1,
      { chatDefaultsJson: null },
    );
    expect(read.success).toBe(false);
  });

  test("rejects a structurally wrong document", () => {
    const read = readStoredChatDefaults(1, {
      chatDefaultsJson: { timeoutSeconds: "soon" },
    });
    expect(read.success).toBe(false);
  });
});
