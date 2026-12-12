import { describe, expect, test } from "bun:test";
import { readStoredGitHubEventPayload } from "@/integrations/github-events/contracts/github-event-payload-stored";
import { readStoredInboundEventPayload } from "@/integrations/inbound-events/contracts/inbound-event-payload-stored";
import fixture from "../fixtures/v1-issues-opened.json";

describe("GitHub durable payload", () => {
  test("reads the golden v1 payload without stripping raw provider fields", () => {
    expect(readStoredGitHubEventPayload(fixture.schemaVersion, fixture)).toEqual({
      success: true, value: fixture.payloadJson,
    });
    expect(readStoredInboundEventPayload(1, { ...fixture, source: "github" })).toEqual({
      success: true, value: { source: "github", payload: fixture.payloadJson },
    });
  });

  test("rejects unknown versions and broken envelopes", () => {
    expect(readStoredGitHubEventPayload(2, fixture).success).toBe(false);
    expect(readStoredGitHubEventPayload(1, {
      payloadJson: { ...fixture.payloadJson, repo: { id: "999" } },
    }).success).toBe(false);
  });
});
