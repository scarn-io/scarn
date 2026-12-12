/**
 * The setup page looks a setup up by its base key (setups-and-library
 * decision 29): only a live setup is found.
 */
import { describe, expect } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { bugReproEntry, libraryEntryRef } from "@scarn/sdk/library";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "tests/conversations/conversation/repo-conversation-test-support";

const bugRepro = libraryEntryRef(bugReproEntry);

const shortKey = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

describe("GET /setups/by-key/:key", () => {
  const { h, headersFor } = createRepoConversationHarness();
  const project = () =>
    h.apiClient.api.projects({ projectId: h.requireSetup().projectId });
  const byKey = (key: string) =>
    project().setups["by-key"]({ key }).get(headersFor());
  const install = (baseKey: string) =>
    unwrapAsync(
      project().setups.post(
        { entryRef: bugRepro, options: {}, baseKey },
        headersFor(),
      ),
    );

  serialTest("finds the live setup with that key", async () => {
    const baseKey = shortKey("bugs");
    const installed = await install(baseKey);

    const found = await unwrapAsync(byKey(baseKey));

    expect(found.id).toBe(installed.setup.id);
    expect(found.key).toBe(baseKey);
    expect(found.kind).toBe("library");
  });

  serialTest("is 404 for an unknown or uninstalled key", async () => {
    const missing = await byKey(shortKey("nope"));
    expect(missing.status).toBe(404);
    expect((missing.error?.value as { code?: string }).code).toBe(
      "SETUP_NOT_FOUND",
    );

    const baseKey = shortKey("gone");
    const installed = await install(baseKey);
    await unwrapAsync(
      project()
        .setups({ setupId: parseUuidV7(installed.setup.id) })
        .delete(undefined, headersFor()),
    );

    expect((await byKey(baseKey)).status).toBe(404);
  });
});
